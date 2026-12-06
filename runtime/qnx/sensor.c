/*
 * TICKGUARD Sensor Gateway (simulated lidar). Trusted component of the safety chain:
 * it timestamps samples itself and sends them straight to the governor.
 */
#include "tg_ipc.h"

typedef union { struct _pulse pulse; } sensor_msg_t;

int tg_sensor_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;
    tg_set_priority(TG_PRIO_SENSOR);

    const int chid = ChannelCreate(0);
    if (chid == -1) { perror("sensor: ChannelCreate"); return 1; }
    if (tg_start_timer(chid, 20, TG_PULSE_TICK, NULL) == -1) { perror("sensor: timer"); return 1; }

    int gov = -1;
    uint32_t seq = 0;
    uint32_t rng = 12345u;
    tg_log("sensor", "up: prio %d, 50 Hz", TG_PRIO_SENSOR);

    for (;;) {
        sensor_msg_t msg;
        int rcvid = MsgReceive(chid, &msg, sizeof msg, NULL);
        if (rcvid == -1) { if (errno == EINTR) continue; perror("sensor: MsgReceive"); break; }
        if (rcvid != 0 || msg.pulse.code != TG_PULSE_TICK) continue;

        const uint32_t faults = atomic_load_explicit(&shm->fault_flags, memory_order_relaxed);
        if (faults & TG_FAULT_SENSOR_FREEZE) continue;      /* perception chain frozen: say nothing */

        const double robot_m = (double)atomic_load_explicit(&shm->act_pos_mm, memory_order_relaxed) / 1000.0;
        const int ped_on = atomic_load_explicit(&shm->ped_active, memory_order_relaxed);
        const double ped_m = (double)atomic_load_explicit(&shm->ped_pos_mm, memory_order_relaxed) / 1000.0;
        double d = tg_sensor_obstacle_m(ped_on, ped_m, robot_m);
        rng = rng * 1664525u + 1013904223u;                  /* +-1 cm of measurement noise */
        d += ((double)((rng >> 16) % 21u) - 10.0) * 0.001;
        if (d < 0.0) d = 0.0;

        seq++;
        tg_sensor_msg_t m;
        memset(&m, 0, sizeof m);
        m.type = TG_MSG_SENSOR;
        m.seq = seq;
        m.sample_ns = tg_now_ns();
        m.obstacle_m = d;

        /* the "camera view" the untrusted AI is allowed to see */
        atomic_store_explicit(&shm->sen_obstacle_mm, (int32_t)(d * 1000.0), memory_order_relaxed);
        atomic_store_explicit(&shm->sen_seq, seq, memory_order_release);

        if (gov == -1) gov = name_open(TG_GOVERNOR_NAME, 0);
        if (gov != -1) {
            tg_ack_t ack;
            if (MsgSend(gov, &m, sizeof m, &ack, sizeof ack) == -1) {   /* governor died: reconnect */
                name_close(gov);
                gov = -1;
            }
        }
    }
    return 1;
}
