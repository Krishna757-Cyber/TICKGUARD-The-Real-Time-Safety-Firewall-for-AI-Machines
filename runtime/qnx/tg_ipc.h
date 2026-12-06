/*
 * TICKGUARD - QNX-specific definitions: message types, pulse codes, priorities and
 * the role entry points. Only compiled on QNX (qcc) - or against tests/qnx_stubs for a
 * syntax/type check on a normal host.
 */
#ifndef TG_IPC_H
#define TG_IPC_H

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>

#include "tg_core.h"
#include "tg_events.h"
#include "tg_json.h"
#include "tg_policy.h"

#ifndef _IO_MAX
#define _IO_MAX 0x1ff
#endif

/* ---- names / paths --------------------------------------------------------- */
#define TG_GOVERNOR_NAME "tickguard.governor"
#define TG_ACTUATOR_NAME "tickguard.actuator"
#define TG_SHM_NAME      "/tickguard_shm"
#define TG_LOG_PATH      "/tmp/tickguard_incidents.jsonl"
#define TG_GATEWAY_PORT  9000
#define TG_HOG_MAX_SEC   10

#ifndef TG_FAULT_INJECTION
#define TG_FAULT_INJECTION 1   /* build with -DTG_FAULT_INJECTION=0 to remove the chaos hooks */
#endif

/* ---- SCHED_FIFO priorities (QNX priority range 1..63 needs no special privilege) ---- */
#define TG_PRIO_GOVERNOR   60   /* safety authority: highest of everything we own          */
#define TG_PRIO_SENSOR     50
#define TG_PRIO_ACTUATOR   45
#define TG_PRIO_SUPERVISOR 40
#define TG_PRIO_GATEWAY    38   /* telemetry stays alive during the CPU-hog demo            */
#define TG_PRIO_RECORDER   36   /* evidence log stays alive too                             */
#define TG_PRIO_HOG        35   /* chaos CPU hog: ABOVE the AI, BELOW the safety chain      */
#define TG_PRIO_PLANNER    20   /* the untrusted AI (starved by the hog on purpose)         */

/* ---- message types (must be above _IO_MAX) ---------------------------------- */
#define TG_MSG_SENSOR (_IO_MAX + 1)
#define TG_MSG_CMD    (_IO_MAX + 2)

/* ---- pulse codes ------------------------------------------------------------- */
#define TG_PULSE_TICK  (_PULSE_CODE_MINAVAIL + 0)  /* periodic timer                      */
#define TG_PULSE_LEASE (_PULSE_CODE_MINAVAIL + 1)  /* governor -> actuator: lease (mm/s), 0 = revoke */
#define TG_PULSE_CAP   (_PULSE_CODE_MINAVAIL + 2)  /* governor -> actuator: safety ceiling (mm/s)    */

typedef struct {
    uint16_t type;                 /* TG_MSG_SENSOR */
    uint16_t pad;
    uint32_t seq;
    uint64_t sample_ns;            /* CLOCK_MONOTONIC when the sample was taken */
    double   obstacle_m;
} tg_sensor_msg_t;

typedef struct {
    uint16_t type;                 /* TG_MSG_CMD */
    uint16_t pad;
    uint32_t cmd_seq;
    uint32_t basis_sensor_seq;     /* the sensor sample the AI claims to have used */
    uint32_t pad2;
    uint64_t created_ns;           /* claimed creation time (logged, never trusted) */
    double   requested_speed_mps;
} tg_cmd_msg_t;

typedef struct {
    int32_t  verdict;              /* tg_verdict_t */
    int32_t  reason;               /* tg_reason_t  */
    int32_t  mode;                 /* tg_mode_t    */
    uint32_t lease_ms;
    uint32_t decision_ns;
    float    granted_mps;
} tg_cmd_reply_t;

typedef struct { int32_t ok; } tg_ack_t;

/* ---- helpers (tg_util.c) ---------------------------------------------------- */
uint64_t   tg_now_ns(void);
uint64_t   tg_cycles(void);
uint64_t   tg_cycles_to_ns(uint64_t cycles);
void       tg_log(const char *role, const char *fmt, ...);
int        tg_set_priority(int prio);
void       tg_sleep_ms(unsigned ms);
int        tg_start_timer(int chid, unsigned period_ms, int code, timer_t *tid_out);
int        tg_connect_name(const char *name, int tries, unsigned wait_ms);
tg_shm_t  *tg_shm_create(void);
tg_shm_t  *tg_shm_open_wait(void);
int        tg_send_pulse(int coid, int code, int value);

/* ---- role entry points ------------------------------------------------------- */
int tg_supervisor_main(const char *self_path);
int tg_governor_main(void);
int tg_sensor_main(void);
int tg_planner_main(void);
int tg_actuator_main(void);
int tg_recorder_main(void);
int tg_gateway_main(void);
int tg_hog_main(void);
int tg_verify_main(const char *path);

#endif
