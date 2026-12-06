/*
 * TICKGUARD AI Planner - a stand-in for an UNTRUSTED AI motion planner.
 * It runs at a LOW priority and can misbehave on demand (delay, blindness, malicious
 * setpoints, link loss). Whatever it does, only the governor decides what reaches the actuator.
 * (The crash fault is injected from outside by the supervisor with SIGKILL.)
 */
#include "tg_ipc.h"

int tg_planner_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;
    tg_set_priority(TG_PRIO_PLANNER);

    int gov = -1;
    uint32_t cmd_seq = 0;
    int32_t last_reason = -1;
    tg_log("planner", "up: prio %d, 10 Hz (untrusted)", TG_PRIO_PLANNER);

    for (;;) {
        tg_sleep_ms(100);
        const uint32_t faults = atomic_load_explicit(&shm->fault_flags, memory_order_relaxed);
        if (faults & TG_FAULT_AI_FREEZE) continue;                        /* link lost: send nothing */

        /* "perceive": the AI only sees its own (untrusted) copy of the sensor view */
        const uint32_t basis = atomic_load_explicit(&shm->sen_seq, memory_order_acquire);
        const double seen_m = (double)atomic_load_explicit(&shm->sen_obstacle_mm, memory_order_relaxed) / 1000.0;
        const uint64_t created = tg_now_ns();

        if (faults & TG_FAULT_AI_DELAY) tg_sleep_ms(300);                 /* slow inference */

        tg_cmd_msg_t m;
        memset(&m, 0, sizeof m);
        m.type = TG_MSG_CMD;
        m.cmd_seq = ++cmd_seq;
        m.basis_sensor_seq = basis;
        m.created_ns = created;
        m.requested_speed_mps = tg_ai_desired_speed(seen_m, faults);

        if (gov == -1) gov = name_open(TG_GOVERNOR_NAME, 0);
        if (gov == -1) continue;

        tg_cmd_reply_t rep;
        if (MsgSend(gov, &m, sizeof m, &rep, sizeof rep) == -1) {         /* governor gone: reconnect */
            name_close(gov);
            gov = -1;
            continue;
        }
        if (rep.reason != last_reason) {                                  /* log only on change */
            last_reason = rep.reason;
            tg_log("planner", "asked %.2f m/s -> %s (%s), granted %.2f m/s, mode %s, decision %u ns",
                   m.requested_speed_mps, tg_verdict_str((tg_verdict_t)rep.verdict),
                   tg_reason_str((tg_reason_t)rep.reason), (double)rep.granted_mps,
                   tg_mode_str((tg_mode_t)rep.mode), rep.decision_ns);
        }
    }
}
