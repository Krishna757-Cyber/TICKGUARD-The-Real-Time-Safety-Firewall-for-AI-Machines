/* TICKGUARD safety policy implementation (pure C). See tg_policy.h. */
#include "tg_policy.h"

#include <math.h>
#include <string.h>

static const double MODE_CAP[4] = { TG_MAX_SPEED_MPS, 1.0, 0.4, 0.0 };

static const char *const MODE_NAME[4] = {
    "NORMAL", "CAUTION", "RESTRICTED", "PROTECTIVE_STOP"
};

static const char *const VERDICT_NAME[3] = { "allow", "clamp", "reject" };

static const char *const REASON_NAME[TG_R_COUNT] = {
    "fresh_and_clear",
    "stop_accepted",
    "clamped_by_stopping_envelope",
    "clamped_by_operating_mode",
    "invalid_command",
    "speed_over_hard_limit",
    "protective_stop_active",
    "sensor_basis_unknown",
    "command_expired",
    "sensor_data_stale",
    "obstacle_inside_stopping_envelope"
};

double tg_mode_cap(tg_mode_t m)
{
    if ((unsigned)m > 3u) return 0.0;
    return MODE_CAP[m];
}

/* d_stop = v * t_r + v^2 / (2a) + d_margin */
double tg_stopping_distance(double v)
{
    if (!(v > 0.0) || !isfinite(v)) return TG_MARGIN_M;
    return v * TG_REACTION_S + (v * v) / (2.0 * TG_BRAKE_DECEL_MPS2) + TG_MARGIN_M;
}

/* Largest v such that v*t_r + v^2/(2a) + margin <= d  (positive root of the quadratic). */
double tg_max_safe_speed(double d)
{
    if (!isfinite(d)) return 0.0;
    double avail = d - TG_MARGIN_M;
    if (avail <= 0.0) return 0.0;
    const double a = TG_BRAKE_DECEL_MPS2;
    const double tr = TG_REACTION_S;
    double v = a * (-tr + sqrt(tr * tr + 2.0 * avail / a));
    return (v > 0.0) ? v : 0.0;
}

void tg_evaluate(const tg_eval_in_t *in, tg_eval_out_t *out)
{
    memset(out, 0, sizeof(*out));
    out->verdict = TG_REJECT;
    out->reason = TG_R_INVALID;

    const double v = in->requested_speed_mps;
    out->max_safe_speed_mps = tg_max_safe_speed(in->obstacle_distance_m);
    out->stopping_distance_m = tg_stopping_distance((isfinite(v) && v > 0.0) ? v : 0.0);

    /* 1. Malformed or over-limit requests are always rejected. */
    if (!isfinite(v) || v < 0.0) { out->reason = TG_R_INVALID; return; }
    if (v > TG_MAX_SPEED_MPS)    { out->reason = TG_R_SPEED_OVER_LIMIT; return; }

    /* 2. Fail-safe asymmetry: a request to STOP is always honoured, even in a protective stop. */
    if (v == 0.0) {
        out->verdict = TG_ALLOW;
        out->reason = TG_R_STOP_ACCEPTED;
        return;
    }

    /* 3. Movement is not permitted at all in protective stop. */
    if (in->mode == TG_MODE_PROTECTIVE_STOP) { out->reason = TG_R_MODE_STOP; return; }

    /* 4. Temporal checks - based only on data the governor measured itself. */
    if (!in->basis_known)                         { out->reason = TG_R_BASIS_UNKNOWN; return; }
    if (in->basis_age_ms > TG_MAX_DATA_AGE_MS)    { out->reason = TG_R_COMMAND_EXPIRED; return; }
    if (in->sensor_age_ms > TG_MAX_SENSOR_AGE_MS) { out->reason = TG_R_SENSOR_STALE; return; }

    /* 5. Spatial check - stopping envelope and operating-mode ceiling. */
    const double mode_cap = tg_mode_cap(in->mode);
    const double cap = (out->max_safe_speed_mps < mode_cap) ? out->max_safe_speed_mps : mode_cap;

    if (cap < TG_MIN_USEFUL_SPEED_MPS) { out->reason = TG_R_OBSTACLE; return; }

    if (v <= cap + 1e-9) {
        out->verdict = TG_ALLOW;
        out->reason = TG_R_OK;
        out->granted_speed_mps = v;
    } else {
        out->verdict = TG_CLAMP;
        out->reason = (out->max_safe_speed_mps < mode_cap) ? TG_R_CLAMPED_ENVELOPE : TG_R_CLAMPED_MODE;
        out->granted_speed_mps = cap;
    }
}

/* Only rejections caused by the AI's own behaviour count towards "AI is misbehaving". */
int tg_reason_blames_ai(tg_reason_t r)
{
    return r == TG_R_INVALID || r == TG_R_SPEED_OVER_LIMIT ||
           r == TG_R_BASIS_UNKNOWN || r == TG_R_COMMAND_EXPIRED;
}

tg_mode_t tg_required_mode(const tg_health_t *h)
{
    if (h->sensor_age_ms > TG_MAX_SENSOR_AGE_MS)    return TG_MODE_PROTECTIVE_STOP;
    if (h->obstacle_distance_m < TG_NEAR_STOP_M)    return TG_MODE_PROTECTIVE_STOP;
    if (h->consecutive_ai_rejects >= 3u)            return TG_MODE_RESTRICTED;
    if (h->obstacle_distance_m < TG_CAUTION_DISTANCE_M) return TG_MODE_CAUTION;
    if (h->rejected_recently || h->ai_silence_ms > TG_AI_SILENCE_CAUTION_MS) return TG_MODE_CAUTION;
    return TG_MODE_NORMAL;
}

int tg_mode_step(tg_mode_state_t *s, tg_mode_t required, uint64_t now_ns)
{
    const uint64_t hold_ns = (uint64_t)TG_RECOVER_MS * 1000000ULL;

    if (required > s->mode) {            /* escalate immediately */
        s->mode = required;
        s->below_since_ns = 0;
        return 1;
    }
    if (required < s->mode) {            /* de-escalate one level after the hold time */
        if (s->below_since_ns == 0) {
            s->below_since_ns = now_ns;
        } else if (now_ns - s->below_since_ns >= hold_ns) {
            s->mode = (tg_mode_t)((int)s->mode - 1);
            s->below_since_ns = now_ns;
            return 1;
        }
        return 0;
    }
    s->below_since_ns = 0;
    return 0;
}

const char *tg_mode_str(tg_mode_t m)
{
    return ((unsigned)m > 3u) ? "UNKNOWN" : MODE_NAME[m];
}

const char *tg_verdict_str(tg_verdict_t v)
{
    return ((unsigned)v > 2u) ? "unknown" : VERDICT_NAME[v];
}

const char *tg_reason_str(tg_reason_t r)
{
    return ((unsigned)r >= (unsigned)TG_R_COUNT) ? "unknown" : REASON_NAME[r];
}
