/*
 * TICKGUARD - safety policy (pure C, no QNX dependency, unit-testable on any host)
 *
 * All numbers below are ILLUSTRATIVE PROTOTYPE PARAMETERS. They are not validated
 * medical / robotics safety limits and this code is not safety certified.
 */
#ifndef TG_POLICY_H
#define TG_POLICY_H

#include <stdint.h>

/* ---- policy parameters -------------------------------------------------- */
#define TG_MAX_SPEED_MPS          1.5    /* hard speed limit the AI may never exceed   */
#define TG_MAX_DATA_AGE_MS        150.0  /* max age of the sensor snapshot an AI cmd used */
#define TG_MAX_SENSOR_AGE_MS      120.0  /* max age of the newest trusted sensor sample   */
#define TG_REACTION_S             0.100  /* assumed reaction budget                      */
#define TG_BRAKE_DECEL_MPS2       0.8    /* assumed (conservative) braking deceleration  */
#define TG_ACCEL_MPS2             0.6    /* simulated actuator acceleration              */
#define TG_MARGIN_M               0.30   /* extra safety margin                          */
#define TG_SENSOR_RANGE_M         8.0    /* "clear" distance reported when nothing seen  */
#define TG_CORRIDOR_M             20.0   /* length of the simulated looped corridor      */
#define TG_MIN_USEFUL_SPEED_MPS   0.05   /* below this a clamp is treated as a rejection */
#define TG_LEASE_MS               250    /* lifetime of a granted movement lease         */
#define TG_RECOVER_MS             1000   /* hold time before stepping down one mode      */
#define TG_NEAR_STOP_M            0.60   /* obstacle closer than this => protective stop */
#define TG_CAUTION_DISTANCE_M     2.50   /* obstacle closer than this => at least caution */
#define TG_AI_SILENCE_CAUTION_MS  1000.0 /* AI silent this long => at least caution      */
#define TG_CAP_KEEPALIVE_MS       150    /* actuator dead-man: governor silent this long => stop */

typedef enum {
    TG_MODE_NORMAL = 0,
    TG_MODE_CAUTION = 1,
    TG_MODE_RESTRICTED = 2,
    TG_MODE_PROTECTIVE_STOP = 3
} tg_mode_t;

typedef enum { TG_ALLOW = 0, TG_CLAMP = 1, TG_REJECT = 2 } tg_verdict_t;

typedef enum {
    TG_R_OK = 0,
    TG_R_STOP_ACCEPTED,
    TG_R_CLAMPED_ENVELOPE,
    TG_R_CLAMPED_MODE,
    TG_R_INVALID,
    TG_R_SPEED_OVER_LIMIT,
    TG_R_MODE_STOP,
    TG_R_BASIS_UNKNOWN,
    TG_R_COMMAND_EXPIRED,
    TG_R_SENSOR_STALE,
    TG_R_OBSTACLE,
    TG_R_COUNT
} tg_reason_t;

/* Inputs to a command evaluation. Everything except requested_speed_mps comes from
 * data the GOVERNOR itself measured - the AI cannot lie about sensor age or distance. */
typedef struct {
    double    requested_speed_mps;
    int       basis_known;          /* governor found the sensor sample the AI claims to have used */
    double    basis_age_ms;         /* age of that sample, measured by the governor */
    double    sensor_age_ms;        /* age of newest sample from the sensor gateway  */
    double    obstacle_distance_m;  /* from newest sample                            */
    tg_mode_t mode;
} tg_eval_in_t;

typedef struct {
    tg_verdict_t verdict;
    tg_reason_t  reason;
    double       granted_speed_mps;
    double       stopping_distance_m; /* envelope for the REQUESTED speed */
    double       max_safe_speed_mps;  /* highest speed the envelope allows at this distance */
} tg_eval_out_t;

/* Health snapshot used to decide the required operating mode. */
typedef struct {
    double   sensor_age_ms;
    double   obstacle_distance_m;
    double   ai_silence_ms;
    uint32_t consecutive_ai_rejects;
    int      rejected_recently;
} tg_health_t;

typedef struct {
    tg_mode_t mode;
    uint64_t  below_since_ns; /* 0 = required mode is not currently below the active mode */
} tg_mode_state_t;

double      tg_mode_cap(tg_mode_t m);
double      tg_stopping_distance(double speed_mps);
double      tg_max_safe_speed(double obstacle_distance_m);
void        tg_evaluate(const tg_eval_in_t *in, tg_eval_out_t *out);
int         tg_reason_blames_ai(tg_reason_t r);
tg_mode_t   tg_required_mode(const tg_health_t *h);
/* Escalation is immediate; de-escalation needs TG_RECOVER_MS per level. Returns 1 if mode changed. */
int         tg_mode_step(tg_mode_state_t *s, tg_mode_t required, uint64_t now_ns);

const char *tg_mode_str(tg_mode_t m);
const char *tg_verdict_str(tg_verdict_t v);
const char *tg_reason_str(tg_reason_t r);

#endif /* TG_POLICY_H */
