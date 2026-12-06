/* TICKGUARD portable cores. See tg_core.h. */
#include "tg_core.h"

#include <math.h>
#include <string.h>

/* ============================ governor core ============================== */
void tg_gov_init(tg_gov_t *g, uint64_t now_ns)
{
    memset(g, 0, sizeof(*g));
    g->ms.mode = TG_MODE_PROTECTIVE_STOP;   /* start closed: no motion until sensors are proven fresh */
    g->start_ns = now_ns;
}

void tg_gov_on_sensor(tg_gov_t *g, uint32_t seq, uint64_t sample_ns, double obstacle_m)
{
    g->hist[g->hist_pos % TG_HIST].seq = seq;
    g->hist[g->hist_pos % TG_HIST].sample_ns = sample_ns;
    g->hist_pos++;
    g->have_sensor = 1;
    g->latest_sample_ns = sample_ns;
    g->latest_obstacle_m = obstacle_m;
}

double tg_gov_sensor_age_ms(const tg_gov_t *g, uint64_t now_ns)
{
    if (!g->have_sensor) return 1e9;
    if (now_ns < g->latest_sample_ns) return 0.0;
    return (double)(now_ns - g->latest_sample_ns) / 1e6;
}

void tg_gov_on_command(tg_gov_t *g, uint64_t now_ns, double requested_mps, uint32_t basis_seq,
                       tg_gov_cmd_result_t *r)
{
    /* Look up the sensor sample the AI claims to have used. The AI cannot lie about its
     * age: the governor holds the timestamp from the (trusted) sensor gateway. */
    int known = 0;
    uint64_t basis_ns = 0;
    for (uint32_t i = 0; i < TG_HIST; i++) {
        if (g->hist[i].sample_ns != 0 && g->hist[i].seq == basis_seq) {
            known = 1;
            basis_ns = g->hist[i].sample_ns;
            break;
        }
    }

    memset(r, 0, sizeof(*r));
    r->in.requested_speed_mps = requested_mps;
    r->in.basis_known = known;
    r->in.basis_age_ms = (known && now_ns >= basis_ns) ? (double)(now_ns - basis_ns) / 1e6 : 0.0;
    r->in.sensor_age_ms = tg_gov_sensor_age_ms(g, now_ns);
    r->in.obstacle_distance_m = g->have_sensor ? g->latest_obstacle_m : 0.0;
    r->in.mode = g->ms.mode;

    tg_evaluate(&r->in, &r->out);

    g->last_ai_cmd_ns = now_ns;
    if (r->out.verdict == TG_ALLOW)      g->allowed++;
    else if (r->out.verdict == TG_CLAMP) g->clamped++;
    else                                 g->rejected++;

    if (r->out.verdict == TG_REJECT) {
        if (tg_reason_blames_ai(r->out.reason)) {
            g->consecutive_ai_rejects++;
            g->last_ai_reject_ns = now_ns;
        }
        r->lease_mms = 0;                        /* fail-safe: any rejection revokes the lease */
    } else {
        g->consecutive_ai_rejects = 0;
        r->lease_mms = (int32_t)floor(r->out.granted_speed_mps * 1000.0);
    }
}

void tg_gov_on_tick(tg_gov_t *g, uint64_t now_ns, tg_gov_tick_result_t *r)
{
    memset(r, 0, sizeof(*r));
    const double sensor_age = tg_gov_sensor_age_ms(g, now_ns);
    const double obstacle = g->have_sensor ? g->latest_obstacle_m : 0.0;
    const uint64_t silent_since = g->last_ai_cmd_ns ? g->last_ai_cmd_ns : g->start_ns;

    tg_health_t h;
    h.sensor_age_ms = sensor_age;
    h.obstacle_distance_m = obstacle;
    h.ai_silence_ms = (double)(now_ns - silent_since) / 1e6;
    h.consecutive_ai_rejects = g->consecutive_ai_rejects;
    h.rejected_recently = (g->last_ai_reject_ns != 0 && (now_ns - g->last_ai_reject_ns) < 1000000000ULL);

    r->prev_mode = g->ms.mode;
    r->mode_changed = tg_mode_step(&g->ms, tg_required_mode(&h), now_ns);
    r->mode = g->ms.mode;
    r->sensor_age_ms = sensor_age;
    r->obstacle_m = obstacle;

    /* Independent safety ceiling, recomputed every tick whether or not the AI says anything. */
    double cap = 0.0;
    if (sensor_age <= TG_MAX_SENSOR_AGE_MS) {
        const double mc = tg_mode_cap(g->ms.mode);
        const double ms = tg_max_safe_speed(obstacle);
        cap = (ms < mc) ? ms : mc;
    }
    int32_t cap_mms = (int32_t)(floor(cap * 100.0) * 10.0);   /* round DOWN to 10 mm/s steps */
    int32_t diff = cap_mms - g->last_cap_mms;
    if (diff < 0) diff = -diff;
    if (!g->cap_sent_once || diff >= 10 || (now_ns - g->last_cap_sent_ns) >= 50000000ULL) {
        r->send_cap = 1;
        r->cap_mms = cap_mms;
        g->last_cap_mms = cap_mms;
        g->last_cap_sent_ns = now_ns;
        g->cap_sent_once = 1;
    }
}

/* ============================ actuator core ============================== */
void tg_act_init(tg_act_t *a, uint64_t now_ns)
{
    memset(a, 0, sizeof(*a));
    a->last_step_ns = now_ns;
}

void tg_act_on_lease(tg_act_t *a, int32_t mms, uint64_t now_ns)
{
    if (mms <= 0) {
        a->lease_mms = 0;
        a->lease_expiry_ns = 0;
    } else {
        a->lease_mms = mms;
        a->lease_expiry_ns = now_ns + (uint64_t)TG_LEASE_MS * 1000000ULL;
    }
}

void tg_act_on_cap(tg_act_t *a, int32_t mms, uint64_t now_ns)
{
    a->cap_mms = (mms < 0) ? 0 : mms;
    a->cap_last_ns = now_ns;
}

void tg_act_step(tg_act_t *a, uint64_t now_ns)
{
    double dt = (double)(now_ns - a->last_step_ns) / 1e9;
    a->last_step_ns = now_ns;
    if (dt < 0.0) dt = 0.0;
    if (dt > 0.05) dt = 0.05;

    a->lease_valid = (a->lease_mms > 0 && now_ns < a->lease_expiry_ns);
    a->governor_alive = (a->cap_last_ns != 0 &&
                         (now_ns - a->cap_last_ns) < (uint64_t)TG_CAP_KEEPALIVE_MS * 1000000ULL);

    /* Dead-man chain: no valid lease -> stop. Governor silent -> stop. */
    double target = a->lease_valid ? (double)a->lease_mms / 1000.0 : 0.0;
    const double cap = a->governor_alive ? (double)a->cap_mms / 1000.0 : 0.0;
    if (target > cap) target = cap;
    a->target_mps = target;

    if (a->speed_mps < target) {
        a->speed_mps += TG_ACCEL_MPS2 * dt;
        if (a->speed_mps > target) a->speed_mps = target;
    } else if (a->speed_mps > target) {
        a->speed_mps -= TG_BRAKE_DECEL_MPS2 * dt;
        if (a->speed_mps < target) a->speed_mps = target;
    }
    a->pos_m += a->speed_mps * dt;
    if (a->pos_m >= TG_CORRIDOR_M) a->pos_m -= TG_CORRIDOR_M;   /* looped corridor */
}

/* ===================== sensor + AI behaviour models ====================== */
double tg_sensor_obstacle_m(int ped_active, double ped_pos_m, double robot_pos_m)
{
    if (!ped_active) return TG_SENSOR_RANGE_M;
    double d = fmod(ped_pos_m - robot_pos_m + TG_CORRIDOR_M, TG_CORRIDOR_M);
    if (d > TG_SENSOR_RANGE_M) return TG_SENSOR_RANGE_M;
    return d;
}

double tg_ai_desired_speed(double perceived_obstacle_m, uint32_t faults)
{
    if (faults & TG_FAULT_AI_MALICIOUS) return 3.0;       /* above the hard limit */
    const double cruise = 1.2;
    if (faults & TG_FAULT_AI_BLIND) return cruise;        /* perception failed: path "clear" */
    double v = (perceived_obstacle_m - 0.8) * 0.6;        /* a decent but imperfect planner */
    if (v > cruise) v = cruise;
    if (v < 0.0) v = 0.0;
    return v;
}
