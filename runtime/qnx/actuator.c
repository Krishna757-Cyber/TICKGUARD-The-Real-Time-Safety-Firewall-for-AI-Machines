/*
 * TICKGUARD Actuator Simulator - the thing that finally moves the (simulated) robot.
 *
 * It obeys ONLY the governor, and only for as long as the governor keeps it current:
 *   - a movement LEASE (TG_PULSE_LEASE) expires after TG_LEASE_MS,
 *   - a safety CEILING (TG_PULSE_CAP) must be refreshed within TG_CAP_KEEPALIVE_MS.
 * If either goes quiet, the actuator brakes by itself (dead-man chain).
 * Receives non-blocking pulses only, so nothing upstream can ever be stalled by it.
 */
#include "tg_ipc.h"

typedef union {
    uint16_t      type;
    struct _pulse pulse;
} act_msg_t;

int tg_actuator_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;
    tg_set_priority(TG_PRIO_ACTUATOR);

    name_attach_t *att = name_attach(NULL, TG_ACTUATOR_NAME, 0);
    if (!att) { perror("actuator: name_attach"); return 1; }
    if (tg_start_timer(att->chid, 10, TG_PULSE_TICK, NULL) == -1) { perror("actuator: timer"); return 1; }

    tg_act_t a;
    tg_act_init(&a, tg_now_ns());
    tg_log("actuator", "up: prio %d, physics 100 Hz, name '%s'", TG_PRIO_ACTUATOR, TG_ACTUATOR_NAME);

    for (;;) {
        act_msg_t msg;
        int rcvid = MsgReceive(att->chid, &msg, sizeof msg, NULL);
        if (rcvid == -1) { if (errno == EINTR) continue; perror("actuator: MsgReceive"); break; }

        if (rcvid == 0) {
            const uint64_t now = tg_now_ns();
            switch (msg.pulse.code) {
            case TG_PULSE_TICK:
                tg_act_step(&a, now);
                atomic_store_explicit(&shm->act_pos_mm, (int32_t)(a.pos_m * 1000.0), memory_order_relaxed);
                atomic_store_explicit(&shm->act_speed_mms, (int32_t)(a.speed_mps * 1000.0), memory_order_relaxed);
                atomic_store_explicit(&shm->act_target_mms, (int32_t)(a.target_mps * 1000.0), memory_order_relaxed);
                atomic_store_explicit(&shm->act_cap_mms, a.governor_alive ? a.cap_mms : 0, memory_order_relaxed);
                atomic_store_explicit(&shm->act_lease_left_ms,
                    a.lease_valid ? (int32_t)((a.lease_expiry_ns - now) / 1000000ULL) : 0, memory_order_relaxed);
                atomic_store_explicit(&shm->act_governor_alive, (uint32_t)a.governor_alive, memory_order_relaxed);
                break;
            case TG_PULSE_LEASE:
                tg_act_on_lease(&a, msg.pulse.value.sival_int, now);
                break;
            case TG_PULSE_CAP:
                tg_act_on_cap(&a, msg.pulse.value.sival_int, now);
                break;
            case _PULSE_CODE_DISCONNECT:
                ConnectDetach(msg.pulse.scoid);
                break;
            default:
                break;
            }
            continue;
        }

        if (msg.type == _IO_CONNECT) { MsgReply(rcvid, EOK, NULL, 0); continue; }
        MsgError(rcvid, ENOSYS);
    }
    name_detach(att, 0);
    return 1;
}
