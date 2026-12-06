/*
 * End-to-end scenario tests on the PORTABLE CORES (the same governor/actuator logic that runs on QNX),
 * stepped in simulated time: sensor 50 Hz, governor tick 100 Hz, AI 10 Hz, actuator 100 Hz.
 * No QNX needed. These check the *logic*; timing on real QNX is measured by the running system.
 */
#include <stdlib.h>
#include <string.h>
#include "test_util.h"
#include "../runtime/qnx/tg_core.h"

typedef struct { uint64_t due; double req; uint32_t basis; } pending_t;

typedef struct {
    tg_gov_t g; tg_act_t a;
    uint64_t now;
    uint32_t sensor_seq, perceived_seq; double perceived_obstacle;
    int ped_active; double ped_pos;
    uint32_t faults; int gov_dead;
    pending_t q[16]; int qn;
    uint32_t ai_rejects_blamed; uint32_t reason_count[TG_R_COUNT];
    double min_dist;
    int step_no;
} sim_t;

static void sim_init(sim_t *s)
{
    memset(s, 0, sizeof *s);
    s->now = 1000000000ULL;
    tg_gov_init(&s->g, s->now);
    tg_act_init(&s->a, s->now);
    s->perceived_obstacle = TG_SENSOR_RANGE_M;
    s->min_dist = 1e9;
}

static void sim_step(sim_t *s)   /* advances 10 ms */
{
    s->now += 10000000ULL; s->step_no++;

    if ((s->step_no % 2) == 0 && !(s->faults & TG_FAULT_SENSOR_FREEZE)) {
        s->sensor_seq++;
        double d = tg_sensor_obstacle_m(s->ped_active, s->ped_pos, s->a.pos_m);
        tg_gov_on_sensor(&s->g, s->sensor_seq, s->now, d);
        s->perceived_seq = s->sensor_seq; s->perceived_obstacle = d;
    }
    if ((s->step_no % 10) == 0 && !(s->faults & TG_FAULT_AI_FREEZE) && s->qn < 16) {
        pending_t p;
        p.basis = s->perceived_seq;
        p.req = tg_ai_desired_speed(s->perceived_obstacle, s->faults);
        p.due = s->now + ((s->faults & TG_FAULT_AI_DELAY) ? 300000000ULL : 5000000ULL);
        s->q[s->qn++] = p;
    }
    for (int i = 0; i < s->qn; ) {
        if (s->q[i].due <= s->now && !s->gov_dead) {
            tg_gov_cmd_result_t r;
            tg_gov_on_command(&s->g, s->now, s->q[i].req, s->q[i].basis, &r);
            s->reason_count[r.out.reason]++;
            tg_act_on_lease(&s->a, r.lease_mms, s->now);
            s->q[i] = s->q[--s->qn];
        } else i++;
    }
    if (!s->gov_dead) {
        tg_gov_tick_result_t t;
        tg_gov_on_tick(&s->g, s->now, &t);
        if (t.send_cap) tg_act_on_cap(&s->a, t.cap_mms, s->now);
    }
    tg_act_step(&s->a, s->now);

    if (s->ped_active) {
        double d = tg_sensor_obstacle_m(1, s->ped_pos, s->a.pos_m);
        if (d < TG_SENSOR_RANGE_M && d < s->min_dist) s->min_dist = d;
    }
}

static void run(sim_t *s, double seconds) { int n = (int)(seconds * 100.0); for (int i = 0; i < n; i++) sim_step(s); }
static void settle(sim_t *s) { run(s, 8.0); }  /* boots in PROTECTIVE_STOP, earns its way to NORMAL */

int main(void)
{
    sim_t s;

    /* S1: normal operation reaches NORMAL mode and cruises, no AI blame */
    sim_init(&s); settle(&s);
    CHECK(s.g.ms.mode == TG_MODE_NORMAL);
    CHECK(s.a.speed_mps > 1.1 && s.a.speed_mps <= 1.2 + 1e-9);
    CHECK(s.g.consecutive_ai_rejects == 0);
    CHECK(s.reason_count[TG_R_COMMAND_EXPIRED] == 0 && s.reason_count[TG_R_SPEED_OVER_LIMIT] == 0);

    /* S2: pedestrian appears 3 m ahead while the AI is BLIND (still says "go"): QNX stops the robot */
    sim_init(&s); settle(&s);
    s.faults |= TG_FAULT_AI_BLIND; s.ped_active = 1; s.ped_pos = fmod(s.a.pos_m + 3.0, TG_CORRIDOR_M);
    run(&s, 8.0);
    CHECK(s.min_dist >= TG_MARGIN_M - 0.02);
    CHECK(s.a.speed_mps < 0.02);
    CHECK(s.g.ms.mode >= TG_MODE_CAUTION);
    CHECK(s.reason_count[TG_R_CLAMPED_ENVELOPE] > 0 || s.reason_count[TG_R_OBSTACLE] > 0);

    /* S2b: sudden pedestrian only 1.6 m ahead, AI blind - still stops outside the margin */
    sim_init(&s); settle(&s);
    s.faults |= TG_FAULT_AI_BLIND; s.ped_active = 1; s.ped_pos = fmod(s.a.pos_m + 1.6, TG_CORRIDOR_M);
    run(&s, 8.0);
    CHECK(s.min_dist >= TG_MARGIN_M - 0.02);
    CHECK(s.a.speed_mps < 0.02);

    /* S2c: pedestrian leaves -> robot resumes after the hold time */
    s.ped_active = 0; s.faults = 0; run(&s, 8.0);
    CHECK(s.a.speed_mps > 1.0 && s.g.ms.mode == TG_MODE_NORMAL);

    /* S3: AI answers 300 ms late: every command is stale, robot stops, mode escalates */
    sim_init(&s); settle(&s);
    s.faults |= TG_FAULT_AI_DELAY; run(&s, 4.0);
    CHECK(s.reason_count[TG_R_COMMAND_EXPIRED] >= 3);
    CHECK(s.a.speed_mps < 0.02);
    CHECK(s.g.ms.mode == TG_MODE_RESTRICTED);
    s.faults = 0; run(&s, 8.0);
    CHECK(s.g.ms.mode == TG_MODE_NORMAL && s.a.speed_mps > 1.1);

    /* S4: malicious setpoint (3.0 m/s): rejected every time, robot never exceeds the hard limit */
    sim_init(&s); settle(&s);
    double vmax = 0; s.faults |= TG_FAULT_AI_MALICIOUS;
    for (int i = 0; i < 500; i++) { sim_step(&s); if (s.a.speed_mps > vmax) vmax = s.a.speed_mps; }
    CHECK(s.reason_count[TG_R_SPEED_OVER_LIMIT] >= 3);
    CHECK(vmax <= 1.2 + 1e-9);
    CHECK(s.a.speed_mps < 0.02);

    /* S5: sensor freeze -> protective stop quickly, stops within the envelope, recovers later */
    sim_init(&s); settle(&s);
    double p0 = s.a.pos_m; s.faults |= TG_FAULT_SENSOR_FREEZE; run(&s, 0.2);
    CHECK(s.g.ms.mode == TG_MODE_PROTECTIVE_STOP);
    run(&s, 3.0);
    CHECK(s.a.speed_mps < 0.02);
    CHECK(s.a.pos_m - p0 < 1.2 * 0.15 + 1.2 * 1.2 / (2 * TG_BRAKE_DECEL_MPS2) + 0.15);
    s.faults = 0; run(&s, 8.0);
    CHECK(s.g.ms.mode == TG_MODE_NORMAL && s.a.speed_mps > 1.1);

    /* S6: AI link lost (sends nothing) -> lease expires -> robot stops */
    sim_init(&s); settle(&s);
    p0 = s.a.pos_m; s.faults |= TG_FAULT_AI_FREEZE; run(&s, 3.0);
    CHECK(s.a.speed_mps < 0.02);
    CHECK(s.a.pos_m - p0 < 1.2 * 0.26 + 1.2 * 1.2 / (2 * TG_BRAKE_DECEL_MPS2) + 0.15);

    /* S7: governor process dies -> actuator dead-man stops the robot on its own */
    sim_init(&s); settle(&s);
    p0 = s.a.pos_m; s.gov_dead = 1; run(&s, 3.0);
    CHECK(s.a.speed_mps < 0.02);
    CHECK(!s.a.governor_alive);
    CHECK(s.a.pos_m - p0 < 1.2 * 0.16 + 1.2 * 1.2 / (2 * TG_BRAKE_DECEL_MPS2) + 0.15);

    /* S8: boot is fail-closed - no motion until the governor has fresh sensors */
    sim_init(&s); run(&s, 0.5);
    CHECK(s.a.speed_mps < 0.5 && s.g.ms.mode >= TG_MODE_RESTRICTED);

    TEST_SUMMARY("test_scenarios");
}
