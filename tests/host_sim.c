/*
 * TICKGUARD host-sim - runs the REAL recorder and gateway (same code as on QNX) on Linux/WSL,
 * with the portable governor/actuator cores standing in for the QNX IPC processes.
 *
 * Purpose: develop and test the Node bridge and the dashboard BEFORE the QNX target is ready,
 * and generate protocol fixtures. The gateway reports platform "Linux", so a correct dashboard
 * shows a red "NOT RUNNING ON QNX - HOST SIMULATION" banner. Never use this for the final demo.
 *
 *   ./build/host-sim [seconds]     (default: run until Ctrl-C)
 */
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/wait.h>
#include <unistd.h>

#include "../runtime/qnx/tg_ipc.h"

static volatile sig_atomic_t g_stop = 0;
static void on_sig(int s) { (void)s; g_stop = 1; }

typedef struct { uint64_t due; double req; uint32_t basis; } pending_t;

static void emit_decision(tg_shm_t *shm, const tg_gov_t *g, const tg_gov_cmd_result_t *r, uint64_t now, uint32_t cmd, double req, uint32_t dec_ns)
{
    tg_event_t ev;
    memset(&ev, 0, sizeof ev);
    ev.t_ns = now; ev.type = TG_EV_DECISION; ev.cmd_seq = cmd;
    ev.verdict = r->out.verdict; ev.reason = r->out.reason; ev.mode = g->ms.mode;
    ev.requested_mps = (float)req; ev.granted_mps = (float)r->out.granted_speed_mps;
    ev.basis_age_ms = (float)r->in.basis_age_ms;
    ev.sensor_age_ms = (float)((r->in.sensor_age_ms > 99999.0) ? 99999.0 : r->in.sensor_age_ms);
    ev.obstacle_m = (float)r->in.obstacle_distance_m; ev.stopping_m = (float)r->out.stopping_distance_m;
    ev.decision_ns = dec_ns;
    tg_ring_publish(shm, &ev);
    atomic_store(&shm->gov_last_decision_ns, dec_ns);
    if (dec_ns > atomic_load(&shm->gov_max_decision_ns)) atomic_store(&shm->gov_max_decision_ns, dec_ns);
    atomic_store(&shm->gov_allowed, g->allowed);
    atomic_store(&shm->gov_clamped, g->clamped);
    atomic_store(&shm->gov_rejected, g->rejected);
}

int main(int argc, char **argv)
{
    const double run_s = (argc > 1) ? atof(argv[1]) : 0.0;
    signal(SIGINT, on_sig);
    signal(SIGTERM, on_sig);
    signal(SIGCHLD, SIG_DFL);
    remove(TG_LOG_PATH);

    tg_shm_t *shm = tg_shm_create();
    if (!shm) return 1;

    pid_t rec = fork();
    if (rec == 0) { signal(SIGINT, SIG_DFL); signal(SIGTERM, SIG_DFL); _exit(tg_recorder_main()); }
    pid_t gw = fork();
    if (gw == 0) { signal(SIGINT, SIG_DFL); signal(SIGTERM, SIG_DFL); _exit(tg_gateway_main()); }
    tg_sleep_ms(300);
    tg_log("host-sim", "recorder pid %d, gateway pid %d on TCP :%d  -- HOST SIMULATION, not QNX", (int)rec, (int)gw, TG_GATEWAY_PORT);

    uint64_t now = tg_now_ns();
    tg_gov_t g;  tg_gov_init(&g, now);
    tg_act_t a;  tg_act_init(&a, now);
    pending_t q[16]; int qn = 0;
    uint32_t sensor_seq = 0, cmd_seq = 0, perceived_seq = 0;
    double perceived_m = TG_SENSOR_RANGE_M;
    uint64_t gov_dead_until = 0, ai_dead_until = 0, hog_until = 0;
    uint32_t rng = 777;
    const uint64_t t_start = now;
    int step = 0;

    while (!g_stop && (run_s <= 0.0 || (double)(tg_now_ns() - t_start) / 1e9 < run_s)) {
        tg_sleep_ms(10);
        now = tg_now_ns();
        step++;
        uint32_t f = atomic_load(&shm->fault_flags);

        /* one-shot process faults, as the supervisor would do them */
        if (f & TG_FAULT_AI_CRASH) { atomic_fetch_and(&shm->fault_flags, ~TG_FAULT_AI_CRASH); ai_dead_until = now + 500000000ULL; atomic_fetch_add(&shm->ai_restarts, 1u); qn = 0; }
        if (f & TG_FAULT_GOV_KILL) { atomic_fetch_and(&shm->fault_flags, ~TG_FAULT_GOV_KILL); gov_dead_until = now + 200000000ULL; atomic_fetch_add(&shm->gov_restarts, 1u); }
        if ((f & TG_FAULT_CPU_HOG) && hog_until == 0) { hog_until = now + (uint64_t)TG_HOG_MAX_SEC * 1000000000ULL; atomic_store(&shm->hog_active, 1u); }
        if (hog_until && (now > hog_until || !(f & TG_FAULT_CPU_HOG))) { hog_until = 0; atomic_store(&shm->hog_active, 0u); atomic_fetch_and(&shm->fault_flags, ~TG_FAULT_CPU_HOG); }
        f = atomic_load(&shm->fault_flags);
        const int gov_up = (now >= gov_dead_until);
        if (gov_up && gov_dead_until != 0) { tg_gov_init(&g, now); gov_dead_until = 0; }   /* restarted governor boots fail-closed */

        /* sensor, 50 Hz */
        if ((step % 2) == 0 && !(f & TG_FAULT_SENSOR_FREEZE)) {
            double d = tg_sensor_obstacle_m(atomic_load(&shm->ped_active), atomic_load(&shm->ped_pos_mm) / 1000.0, a.pos_m);
            rng = rng * 1664525u + 1013904223u;
            d += ((double)((rng >> 16) % 21u) - 10.0) * 0.001; if (d < 0) d = 0;
            sensor_seq++; perceived_seq = sensor_seq; perceived_m = d;
            atomic_store(&shm->sen_obstacle_mm, (int32_t)(d * 1000.0));
            atomic_store(&shm->sen_seq, sensor_seq);
            if (gov_up) tg_gov_on_sensor(&g, sensor_seq, now, d);
        }

        /* AI, 10 Hz (starved while the CPU hog runs, dead while "restarting") */
        if ((step % 10) == 0 && !(f & TG_FAULT_AI_FREEZE) && now >= ai_dead_until && !hog_until && qn < 16) {
            q[qn].basis = perceived_seq;
            q[qn].req = tg_ai_desired_speed(perceived_m, f);
            q[qn].due = now + ((f & TG_FAULT_AI_DELAY) ? 300000000ULL : 5000000ULL);
            qn++;
        }
        for (int i = 0; i < qn; ) {
            if (q[i].due <= now && gov_up) {
                tg_gov_cmd_result_t r;
                uint64_t c0 = tg_cycles();
                tg_gov_on_command(&g, now, q[i].req, q[i].basis, &r);
                uint32_t dec = (uint32_t)tg_cycles_to_ns(tg_cycles() - c0);
                tg_act_on_lease(&a, r.lease_mms, now);
                emit_decision(shm, &g, &r, now, ++cmd_seq, q[i].req, dec);
                q[i] = q[--qn];
            } else i++;
        }

        /* governor tick, 100 Hz */
        if (gov_up) {
            tg_gov_tick_result_t t;
            tg_gov_on_tick(&g, now, &t);
            if (t.send_cap) tg_act_on_cap(&a, t.cap_mms, now);
            if (t.mode_changed) {
                tg_event_t ev; memset(&ev, 0, sizeof ev);
                ev.t_ns = now; ev.type = TG_EV_MODE; ev.mode = t.mode; ev.prev_mode = t.prev_mode;
                ev.sensor_age_ms = (float)((t.sensor_age_ms > 99999.0) ? 99999.0 : t.sensor_age_ms); ev.obstacle_m = (float)t.obstacle_m;
                tg_ring_publish(shm, &ev);
            }
            atomic_store(&shm->gov_mode, (uint32_t)t.mode);
            atomic_store(&shm->gov_sensor_age_ms, (int32_t)((t.sensor_age_ms > 99999.0) ? 99999.0 : t.sensor_age_ms));
            atomic_store(&shm->gov_obstacle_mm, (int32_t)(t.obstacle_m * 1000.0));
            atomic_fetch_add(&shm->gov_ticks, 1u);
        }

        /* actuator, 100 Hz */
        tg_act_step(&a, now);
        atomic_store(&shm->act_pos_mm, (int32_t)(a.pos_m * 1000.0));
        atomic_store(&shm->act_speed_mms, (int32_t)(a.speed_mps * 1000.0));
        atomic_store(&shm->act_target_mms, (int32_t)(a.target_mps * 1000.0));
        atomic_store(&shm->act_cap_mms, a.governor_alive ? a.cap_mms : 0);
        atomic_store(&shm->act_lease_left_ms, a.lease_valid ? (int32_t)((a.lease_expiry_ns - now) / 1000000ULL) : 0);
        atomic_store(&shm->act_governor_alive, (uint32_t)a.governor_alive);
    }

    kill(rec, SIGTERM); kill(gw, SIGTERM);
    waitpid(rec, NULL, 0); waitpid(gw, NULL, 0);
    shm_unlink(TG_SHM_NAME);
    return 0;
}
