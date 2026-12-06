/* Unit tests for the pure safety policy (runs on any host with gcc). */
#include "test_util.h"
#include "../runtime/qnx/tg_policy.h"

static tg_eval_in_t base(void)
{
    tg_eval_in_t in = {0};
    in.requested_speed_mps = 1.2;
    in.basis_known = 1;
    in.basis_age_ms = 40.0;
    in.sensor_age_ms = 20.0;
    in.obstacle_distance_m = TG_SENSOR_RANGE_M;
    in.mode = TG_MODE_NORMAL;
    return in;
}

int main(void)
{
    tg_eval_in_t in; tg_eval_out_t out;

    /* stopping envelope maths */
    CHECK_NEAR(tg_stopping_distance(1.2), 1.2 * 0.1 + 1.2 * 1.2 / 1.6 + 0.3, 1e-9);
    CHECK_NEAR(tg_stopping_distance(0.0), TG_MARGIN_M, 1e-9);
    for (double d = 0.4; d < 8.0; d += 0.37) {            /* max_safe_speed is the inverse of stopping_distance */
        double v = tg_max_safe_speed(d);
        CHECK(tg_stopping_distance(v) <= d + 1e-6);
        CHECK(v == 0.0 || tg_stopping_distance(v + 0.01) > d);
    }
    CHECK_NEAR(tg_max_safe_speed(0.3), 0.0, 1e-12);
    CHECK_NEAR(tg_max_safe_speed(0.1), 0.0, 1e-12);
    CHECK_NEAR(tg_max_safe_speed(NAN), 0.0, 1e-12);

    /* normal operation */
    in = base(); tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_ALLOW && out.reason == TG_R_OK);
    CHECK_NEAR(out.granted_speed_mps, 1.2, 1e-9);

    /* stale command (age of the sensor snapshot the AI used) */
    in = base(); in.basis_age_ms = 300.0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_COMMAND_EXPIRED);
    CHECK_NEAR(out.granted_speed_mps, 0.0, 1e-12);

    /* unknown basis (AI claims a sensor sample the governor never saw) */
    in = base(); in.basis_known = 0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_BASIS_UNKNOWN);

    /* stale sensor */
    in = base(); in.sensor_age_ms = 500.0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_SENSOR_STALE);

    /* malicious / malformed */
    in = base(); in.requested_speed_mps = 3.0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_SPEED_OVER_LIMIT);
    in = base(); in.requested_speed_mps = NAN; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_INVALID);
    in = base(); in.requested_speed_mps = -0.5; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_INVALID);
    in = base(); in.requested_speed_mps = INFINITY; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT);

    /* obstacle: clamp when some speed is safe, reject when none is */
    in = base(); in.obstacle_distance_m = 1.0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_CLAMP && out.reason == TG_R_CLAMPED_ENVELOPE);
    CHECK(out.granted_speed_mps < 1.2 && out.granted_speed_mps > 0.5);
    CHECK(tg_stopping_distance(out.granted_speed_mps) <= 1.0 + 1e-6);
    in = base(); in.obstacle_distance_m = 0.35; tg_evaluate(&in, &out);   /* 0.05 m of room: only a crawl is safe */
    CHECK(out.verdict == TG_CLAMP && out.granted_speed_mps < 0.25);
    in = base(); in.obstacle_distance_m = 0.305; tg_evaluate(&in, &out);  /* room is below the minimum useful speed */
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_OBSTACLE);
    in = base(); in.obstacle_distance_m = 0.2; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_OBSTACLE);

    /* operating-mode ceilings */
    in = base(); in.mode = TG_MODE_CAUTION; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_CLAMP && out.reason == TG_R_CLAMPED_MODE);
    CHECK_NEAR(out.granted_speed_mps, 1.0, 1e-9);
    in = base(); in.mode = TG_MODE_RESTRICTED; tg_evaluate(&in, &out);
    CHECK_NEAR(out.granted_speed_mps, 0.4, 1e-9);
    in = base(); in.mode = TG_MODE_PROTECTIVE_STOP; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_REJECT && out.reason == TG_R_MODE_STOP);

    /* fail-safe asymmetry: a STOP request is always honoured, even if everything else is bad */
    in = base(); in.requested_speed_mps = 0.0; in.mode = TG_MODE_PROTECTIVE_STOP;
    in.basis_known = 0; in.sensor_age_ms = 9999.0; tg_evaluate(&in, &out);
    CHECK(out.verdict == TG_ALLOW && out.reason == TG_R_STOP_ACCEPTED);

    /* granted speed is NEVER above the request, the hard limit, or the envelope */
    for (double v = 0.0; v <= 1.5; v += 0.1)
        for (double d = 0.0; d <= 8.0; d += 0.25)
            for (int m = 0; m < 4; m++) {
                in = base(); in.requested_speed_mps = v; in.obstacle_distance_m = d; in.mode = (tg_mode_t)m;
                tg_evaluate(&in, &out);
                CHECK(out.granted_speed_mps <= v + 1e-9);
                CHECK(out.granted_speed_mps <= TG_MAX_SPEED_MPS + 1e-9);
                CHECK(out.granted_speed_mps <= tg_mode_cap((tg_mode_t)m) + 1e-9);
                CHECK(out.granted_speed_mps == 0.0 || tg_stopping_distance(out.granted_speed_mps) <= d + 1e-6);
            }

    /* reason blame */
    CHECK(tg_reason_blames_ai(TG_R_COMMAND_EXPIRED) && tg_reason_blames_ai(TG_R_SPEED_OVER_LIMIT));
    CHECK(!tg_reason_blames_ai(TG_R_SENSOR_STALE) && !tg_reason_blames_ai(TG_R_OBSTACLE) && !tg_reason_blames_ai(TG_R_MODE_STOP));

    /* required mode */
    tg_health_t h = { .sensor_age_ms = 10, .obstacle_distance_m = 8, .ai_silence_ms = 50 };
    CHECK(tg_required_mode(&h) == TG_MODE_NORMAL);
    h.obstacle_distance_m = 2.0;                CHECK(tg_required_mode(&h) == TG_MODE_CAUTION);
    h.obstacle_distance_m = 0.5;                CHECK(tg_required_mode(&h) == TG_MODE_PROTECTIVE_STOP);
    h.obstacle_distance_m = 8; h.sensor_age_ms = 500; CHECK(tg_required_mode(&h) == TG_MODE_PROTECTIVE_STOP);
    h.sensor_age_ms = 10; h.consecutive_ai_rejects = 3; CHECK(tg_required_mode(&h) == TG_MODE_RESTRICTED);
    h.consecutive_ai_rejects = 0; h.rejected_recently = 1; CHECK(tg_required_mode(&h) == TG_MODE_CAUTION);
    h.rejected_recently = 0; h.ai_silence_ms = 2000; CHECK(tg_required_mode(&h) == TG_MODE_CAUTION);

    /* mode hysteresis: escalate immediately, de-escalate one level per TG_RECOVER_MS */
    tg_mode_state_t st = { TG_MODE_NORMAL, 0 };
    uint64_t t = 1000000000ULL;
    CHECK(tg_mode_step(&st, TG_MODE_PROTECTIVE_STOP, t) == 1 && st.mode == TG_MODE_PROTECTIVE_STOP);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 10000000ULL) == 0 && st.mode == TG_MODE_PROTECTIVE_STOP);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 500000000ULL) == 0);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 1020000000ULL) == 1 && st.mode == TG_MODE_RESTRICTED);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 1500000000ULL) == 0 && st.mode == TG_MODE_RESTRICTED);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 2030000000ULL) == 1 && st.mode == TG_MODE_CAUTION);
    CHECK(tg_mode_step(&st, TG_MODE_NORMAL, t + 3040000000ULL) == 1 && st.mode == TG_MODE_NORMAL);
    /* a relapse while recovering resets the hold timer */
    tg_mode_state_t s2 = { TG_MODE_CAUTION, 0 };
    tg_mode_step(&s2, TG_MODE_NORMAL, t);
    tg_mode_step(&s2, TG_MODE_CAUTION, t + 900000000ULL);
    CHECK(tg_mode_step(&s2, TG_MODE_NORMAL, t + 1100000000ULL) == 0 && s2.mode == TG_MODE_CAUTION);

    CHECK(tg_reason_str(TG_R_COUNT)[0] == 'u');
    TEST_SUMMARY("test_policy");
}
