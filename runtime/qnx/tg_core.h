/*
 * TICKGUARD - portable cores of the governor, actuator, sensor model and AI model.
 *
 * The QNX processes (governor.c, actuator.c, ...) are thin IPC wrappers around these
 * functions. Because the cores are pure C, the exact same decision logic that runs on
 * QNX is exercised by tests/test_scenarios.c on a normal host.
 */
#ifndef TG_CORE_H
#define TG_CORE_H

#include <stdint.h>

#include "tg_events.h"
#include "tg_policy.h"

/* ============================ governor core ============================== */
#define TG_HIST 64u

typedef struct { uint32_t seq; uint64_t sample_ns; } tg_sample_t;

typedef struct {
    tg_mode_state_t ms;
    tg_sample_t     hist[TG_HIST];
    uint32_t        hist_pos;
    int             have_sensor;
    uint64_t        latest_sample_ns;
    double          latest_obstacle_m;
    uint64_t        start_ns;
    uint64_t        last_ai_cmd_ns;
    uint64_t        last_ai_reject_ns;
    uint32_t        consecutive_ai_rejects;
    uint32_t        allowed, clamped, rejected;
    int32_t         last_cap_mms;
    uint64_t        last_cap_sent_ns;
    int             cap_sent_once;
} tg_gov_t;

typedef struct {
    tg_eval_in_t  in;
    tg_eval_out_t out;
    int32_t       lease_mms;   /* >0 grant/renew a lease at this speed, 0 = revoke the lease */
} tg_gov_cmd_result_t;

typedef struct {
    int       mode_changed;
    tg_mode_t prev_mode;
    tg_mode_t mode;
    int       send_cap;        /* publish a new safety ceiling to the actuator */
    int32_t   cap_mms;
    double    sensor_age_ms;
    double    obstacle_m;
} tg_gov_tick_result_t;

void tg_gov_init(tg_gov_t *g, uint64_t now_ns);
void tg_gov_on_sensor(tg_gov_t *g, uint32_t seq, uint64_t sample_ns, double obstacle_m);
void tg_gov_on_command(tg_gov_t *g, uint64_t now_ns, double requested_mps, uint32_t basis_seq,
                       tg_gov_cmd_result_t *r);
void tg_gov_on_tick(tg_gov_t *g, uint64_t now_ns, tg_gov_tick_result_t *r);
double tg_gov_sensor_age_ms(const tg_gov_t *g, uint64_t now_ns);

/* ============================ actuator core ============================== */
typedef struct {
    double   pos_m, speed_mps;
    int32_t  lease_mms;
    uint64_t lease_expiry_ns;
    int32_t  cap_mms;
    uint64_t cap_last_ns;
    uint64_t last_step_ns;
    double   target_mps;
    int      lease_valid;
    int      governor_alive;
} tg_act_t;

void tg_act_init(tg_act_t *a, uint64_t now_ns);
void tg_act_on_lease(tg_act_t *a, int32_t mms, uint64_t now_ns);  /* 0 revokes */
void tg_act_on_cap(tg_act_t *a, int32_t mms, uint64_t now_ns);
void tg_act_step(tg_act_t *a, uint64_t now_ns);

/* ===================== sensor + AI behaviour models ====================== */
/* Distance from the robot to the pedestrian along the looped corridor (SENSOR_RANGE if none). */
double tg_sensor_obstacle_m(int ped_active, double ped_pos_m, double robot_pos_m);
/* What the (untrusted, simulated) AI asks for, given what it believes about the path ahead. */
double tg_ai_desired_speed(double perceived_obstacle_m, uint32_t fault_flags);

#endif
