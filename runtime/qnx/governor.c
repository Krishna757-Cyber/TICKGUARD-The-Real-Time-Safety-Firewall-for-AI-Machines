/*
 * TICKGUARD Safety Governor - the independent real-time authority.
 *
 *   - Highest SCHED_FIFO priority of every TICKGUARD process.
 *   - Receives trusted sensor samples and UNTRUSTED AI commands over QNX message passing.
 *   - Never makes a blocking call to anything downstream: the actuator is driven with
 *     MsgSendPulse (non-blocking), the dashboard path is a lock-free ring it only writes to.
 *   - Publishes an independent speed ceiling to the actuator every tick, whether or not
 *     the AI says anything. A silent, dead or lying AI cannot keep the robot moving.
 *
 * All decision logic lives in tg_core.c / tg_policy.c (unit-tested on a normal host).
 */
#include "tg_ipc.h"

#include <sys/mman.h>

typedef union {
    uint16_t        type;
    struct _pulse   pulse;
    tg_sensor_msg_t sensor;
    tg_cmd_msg_t    cmd;
} tg_msg_t;

typedef struct {
    int      coid;
    uint64_t next_connect_ns;
} act_link_t;

static void to_actuator(act_link_t *l, int code, int value)
{
    if (l->coid == -1) {
        uint64_t now = tg_now_ns();
        if (now < l->next_connect_ns) return;
        l->next_connect_ns = now + 100000000ULL;          /* retry at most every 100 ms */
        l->coid = name_open(TG_ACTUATOR_NAME, 0);
        if (l->coid == -1) return;
    }
    if (tg_send_pulse(l->coid, code, value) == -1) {      /* actuator gone: reconnect later */
        name_close(l->coid);
        l->coid = -1;
    }
}

static void publish_status(tg_shm_t *shm, const tg_gov_t *g)
{
    atomic_store_explicit(&shm->gov_allowed, g->allowed, memory_order_relaxed);
    atomic_store_explicit(&shm->gov_clamped, g->clamped, memory_order_relaxed);
    atomic_store_explicit(&shm->gov_rejected, g->rejected, memory_order_relaxed);
}

int tg_governor_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;

    tg_set_priority(TG_PRIO_GOVERNOR);
    (void)mlockall(MCL_CURRENT | MCL_FUTURE);             /* no page faults in the safety path (best effort) */

    name_attach_t *att = name_attach(NULL, TG_GOVERNOR_NAME, 0);
    if (!att) { perror("governor: name_attach"); return 1; }

    timer_t tick;
    if (tg_start_timer(att->chid, 10, TG_PULSE_TICK, &tick) == -1) { perror("governor: timer"); return 1; }

    tg_gov_t g;
    tg_gov_init(&g, tg_now_ns());
    act_link_t act = { -1, 0 };
    uint32_t max_dec_ns = 0;

    tg_log("governor", "up: prio %d, name '%s', tick 10 ms, boots in PROTECTIVE_STOP", TG_PRIO_GOVERNOR, TG_GOVERNOR_NAME);

    for (;;) {
        tg_msg_t msg;
        struct _msg_info info;
        int rcvid = MsgReceive(att->chid, &msg, sizeof(msg), &info);
        if (rcvid == -1) {
            if (errno == EINTR) continue;
            perror("governor: MsgReceive");
            break;
        }

        /* ---------------- pulses ---------------- */
        if (rcvid == 0) {
            if (msg.pulse.code == TG_PULSE_TICK) {
                const uint64_t now = tg_now_ns();
                tg_gov_tick_result_t t;
                tg_gov_on_tick(&g, now, &t);

                if (t.send_cap) to_actuator(&act, TG_PULSE_CAP, t.cap_mms);

                if (t.mode_changed) {
                    tg_event_t ev;
                    memset(&ev, 0, sizeof ev);
                    ev.t_ns = now;
                    ev.type = TG_EV_MODE;
                    ev.mode = (int32_t)t.mode;
                    ev.prev_mode = (int32_t)t.prev_mode;
                    ev.sensor_age_ms = (float)((t.sensor_age_ms > 99999.0) ? 99999.0 : t.sensor_age_ms);
                    ev.obstacle_m = (float)t.obstacle_m;
                    tg_ring_publish(shm, &ev);
                    tg_log("governor", "mode %s -> %s", tg_mode_str(t.prev_mode), tg_mode_str(t.mode));
                }

                atomic_store_explicit(&shm->gov_mode, (uint32_t)t.mode, memory_order_relaxed);
                atomic_store_explicit(&shm->gov_sensor_age_ms,
                                      (int32_t)((t.sensor_age_ms > 99999.0) ? 99999.0 : t.sensor_age_ms),
                                      memory_order_relaxed);
                atomic_store_explicit(&shm->gov_obstacle_mm, (int32_t)(t.obstacle_m * 1000.0), memory_order_relaxed);
                atomic_fetch_add_explicit(&shm->gov_ticks, 1u, memory_order_relaxed);
            } else if (msg.pulse.code == _PULSE_CODE_DISCONNECT) {
                ConnectDetach(msg.pulse.scoid);           /* a client went away */
            }
            continue;
        }

        /* ---------------- QNX connection / io messages ---------------- */
        if (msg.type == _IO_CONNECT) {                    /* sent by name_open() */
            MsgReply(rcvid, EOK, NULL, 0);
            continue;
        }
        if (msg.type > _IO_BASE && msg.type <= _IO_MAX) { /* any other system message */
            MsgError(rcvid, ENOSYS);
            continue;
        }

        /* ---------------- TICKGUARD messages ---------------- */
        if (msg.type == TG_MSG_SENSOR) {
            if ((size_t)info.msglen < sizeof(tg_sensor_msg_t)) { MsgError(rcvid, EBADMSG); continue; }
            tg_gov_on_sensor(&g, msg.sensor.seq, msg.sensor.sample_ns, msg.sensor.obstacle_m);
            tg_ack_t ack = { 1 };
            MsgReply(rcvid, EOK, &ack, sizeof ack);
            continue;
        }

        if (msg.type == TG_MSG_CMD) {
            if ((size_t)info.msglen < sizeof(tg_cmd_msg_t)) { MsgError(rcvid, EBADMSG); continue; }

            const uint64_t c0 = tg_cycles();              /* decision latency starts here ...   */
            const uint64_t now = tg_now_ns();
            tg_gov_cmd_result_t r;
            tg_gov_on_command(&g, now, msg.cmd.requested_speed_mps, msg.cmd.basis_sensor_seq, &r);
            to_actuator(&act, TG_PULSE_LEASE, r.lease_mms);
            uint64_t dec_ns = tg_cycles_to_ns(tg_cycles() - c0); /* ... and ends before the reply  */
            if (dec_ns > 0xFFFFFFFFULL) dec_ns = 0xFFFFFFFFULL;

            tg_cmd_reply_t reply;
            memset(&reply, 0, sizeof reply);
            reply.verdict = r.out.verdict;
            reply.reason = r.out.reason;
            reply.mode = g.ms.mode;
            reply.lease_ms = (r.lease_mms > 0) ? TG_LEASE_MS : 0u;
            reply.decision_ns = (uint32_t)dec_ns;
            reply.granted_mps = (float)r.out.granted_speed_mps;
            MsgReply(rcvid, EOK, &reply, sizeof reply);

            /* bookkeeping AFTER the reply so the client is never held up by it */
            tg_event_t ev;
            memset(&ev, 0, sizeof ev);
            ev.t_ns = now;
            ev.type = TG_EV_DECISION;
            ev.cmd_seq = msg.cmd.cmd_seq;
            ev.verdict = r.out.verdict;
            ev.reason = r.out.reason;
            ev.mode = g.ms.mode;
            ev.requested_mps = (float)msg.cmd.requested_speed_mps;
            ev.granted_mps = (float)r.out.granted_speed_mps;
            ev.basis_age_ms = (float)r.in.basis_age_ms;
            ev.sensor_age_ms = (float)((r.in.sensor_age_ms > 99999.0) ? 99999.0 : r.in.sensor_age_ms);
            ev.obstacle_m = (float)r.in.obstacle_distance_m;
            ev.stopping_m = (float)r.out.stopping_distance_m;
            ev.decision_ns = (uint32_t)dec_ns;
            tg_ring_publish(shm, &ev);

            if ((uint32_t)dec_ns > max_dec_ns) max_dec_ns = (uint32_t)dec_ns;
            atomic_store_explicit(&shm->gov_last_decision_ns, (uint32_t)dec_ns, memory_order_relaxed);
            atomic_store_explicit(&shm->gov_max_decision_ns, max_dec_ns, memory_order_relaxed);
            publish_status(shm, &g);
            continue;
        }

        MsgError(rcvid, ENOSYS);
    }

    name_detach(att, 0);
    return 1;
}
