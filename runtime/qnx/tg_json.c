/* TICKGUARD JSON helpers + hash-chained log. See tg_json.h. */
#include "tg_json.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "tg_policy.h"
#include "tg_sha256.h"

static const char *const FAULT_NAMES[TG_FAULT_COUNT] = {
    "sensor_freeze", "ai_delay", "ai_malicious", "ai_blind",
    "ai_freeze", "ai_crash", "governor_kill", "cpu_hog"
};

const char *tg_fault_name(int bit)
{
    return (bit < 0 || bit >= TG_FAULT_COUNT) ? "unknown" : FAULT_NAMES[bit];
}

int tg_fault_from_name(const char *name)
{
    for (int i = 0; i < TG_FAULT_COUNT; i++)
        if (strcmp(name, FAULT_NAMES[i]) == 0) return i;
    return -1;
}

size_t tg_fault_list_json(uint32_t flags, char *buf, size_t cap)
{
    size_t w = 0;
    if (cap < 3) return 0;
    buf[w++] = '[';
    int first = 1;
    for (int i = 0; i < TG_FAULT_COUNT; i++) {
        if (!(flags & (1u << i))) continue;
        int n = snprintf(buf + w, cap - w, "%s\"%s\"", first ? "" : ",", FAULT_NAMES[i]);
        if (n < 0 || (size_t)n >= cap - w) return 0;
        w += (size_t)n;
        first = 0;
    }
    if (w + 2 > cap) return 0;
    buf[w++] = ']';
    buf[w] = '\0';
    return w;
}

size_t tg_event_json(const tg_event_t *e, uint64_t n, int64_t idx, char *buf, size_t cap)
{
    char head[40];
    head[0] = '\0';
    if (idx >= 0) snprintf(head, sizeof head, "\"i\":%lld,", (long long)idx);

    int w;
    if (e->type == TG_EV_MODE) {
        w = snprintf(buf, cap,
            "{%s\"n\":%llu,\"t_ms\":%.3f,\"ev\":\"mode\",\"from\":\"%s\",\"to\":\"%s\","
            "\"sensor_age_ms\":%.1f,\"obstacle_m\":%.2f",
            head, (unsigned long long)n, (double)e->t_ns / 1e6,
            tg_mode_str((tg_mode_t)e->prev_mode), tg_mode_str((tg_mode_t)e->mode),
            (double)e->sensor_age_ms, (double)e->obstacle_m);
    } else {
        w = snprintf(buf, cap,
            "{%s\"n\":%llu,\"t_ms\":%.3f,\"ev\":\"decision\",\"cmd\":%u,\"verdict\":\"%s\","
            "\"reason\":\"%s\",\"req\":%.3f,\"granted\":%.3f,\"basis_age_ms\":%.1f,"
            "\"sensor_age_ms\":%.1f,\"obstacle_m\":%.2f,\"stopping_m\":%.2f,\"mode\":\"%s\","
            "\"decision_us\":%.2f",
            head, (unsigned long long)n, (double)e->t_ns / 1e6, e->cmd_seq,
            tg_verdict_str((tg_verdict_t)e->verdict), tg_reason_str((tg_reason_t)e->reason),
            (double)e->requested_mps, (double)e->granted_mps, (double)e->basis_age_ms,
            (double)e->sensor_age_ms, (double)e->obstacle_m, (double)e->stopping_m,
            tg_mode_str((tg_mode_t)e->mode), (double)e->decision_ns / 1000.0);
    }
    if (w < 0 || (size_t)w >= cap) return 0;
    return (size_t)w;
}

size_t tg_note_json(char *buf, size_t cap, int64_t idx, uint64_t t_ns, const char *name, const char *extra)
{
    char head[40];
    head[0] = '\0';
    if (idx >= 0) snprintf(head, sizeof head, "\"i\":%lld,", (long long)idx);
    int w = snprintf(buf, cap, "{%s\"t_ms\":%.3f,\"ev\":\"%s\"%s%s",
                     head, (double)t_ns / 1e6, name,
                     (extra && extra[0]) ? "," : "", (extra && extra[0]) ? extra : "");
    if (w < 0 || (size_t)w >= cap) return 0;
    return (size_t)w;
}

/* ---- hash chain ---------------------------------------------------------- */
void tg_chain_init(tg_chain_t *c)
{
    memset(c->prev, '0', 64);
    c->prev[64] = '\0';
    c->count = 0;
}

static void chain_hash(const char prev[65], const char *payload, size_t plen, char out[65])
{
    tg_sha256_t s;
    uint8_t dg[32];
    tg_sha256_init(&s);
    tg_sha256_update(&s, prev, 64);
    tg_sha256_update(&s, payload, plen);
    tg_sha256_final(&s, dg);
    tg_hex32(dg, out);
}

size_t tg_chain_seal(tg_chain_t *c, const char *payload, size_t plen, char *out, size_t cap)
{
    char hex[65];
    chain_hash(c->prev, payload, plen, hex);
    int w = snprintf(out, cap, "%.*s,\"prev\":\"%s\",\"hash\":\"%s\"}\n", (int)plen, payload, c->prev, hex);
    if (w < 0 || (size_t)w >= cap) return 0;
    memcpy(c->prev, hex, 65);
    c->count++;
    return (size_t)w;
}

int tg_chain_verify_file(const char *path, tg_chain_t *last, uint64_t *bad_line)
{
    FILE *f = fopen(path, "r");
    if (!f) return 1;
    tg_chain_init(last);
    *bad_line = 0;

    char line[2048];
    uint64_t ln = 0;
    while (fgets(line, sizeof line, f)) {
        ln++;
        size_t len = strlen(line);
        if (len == 0 || line[len - 1] != '\n') { *bad_line = ln; fclose(f); return -1; }
        line[--len] = '\0';

        char *p = strstr(line, ",\"prev\":\"");
        if (!p) { *bad_line = ln; fclose(f); return -1; }
        size_t plen = (size_t)(p - line);
        const char *prev = p + 9;
        const char *h = strstr(prev, "\"hash\":\"");
        if (strlen(prev) < 64 + 3 || memcmp(prev, last->prev, 64) != 0 || !h || strlen(h + 8) < 64) {
            *bad_line = ln; fclose(f); return -1;
        }
        h += 8;
        char want[65];
        chain_hash(last->prev, line, plen, want);
        if (memcmp(want, h, 64) != 0) { *bad_line = ln; fclose(f); return -1; }
        memcpy(last->prev, want, 65);
        last->count++;
    }
    fclose(f);
    return 0;
}

/* ---- tiny JSON readers ---------------------------------------------------- */
static const char *find_value(const char *json, const char *key)
{
    char pat[64];
    int n = snprintf(pat, sizeof pat, "\"%s\"", key);
    if (n < 0 || (size_t)n >= sizeof pat) return NULL;
    const char *p = strstr(json, pat);
    if (!p) return NULL;
    p += n;
    while (*p == ' ' || *p == '\t') p++;
    if (*p != ':') return NULL;
    p++;
    while (*p == ' ' || *p == '\t') p++;
    return p;
}

int tg_json_str(const char *json, const char *key, char *out, size_t n)
{
    const char *p = find_value(json, key);
    if (!p || *p != '"' || n == 0) return 0;
    p++;
    size_t i = 0;
    while (*p && *p != '"' && i + 1 < n) out[i++] = *p++;
    out[i] = '\0';
    return *p == '"';
}

int tg_json_num(const char *json, const char *key, double *out)
{
    const char *p = find_value(json, key);
    if (!p) return 0;
    char *end = NULL;
    double v = strtod(p, &end);
    if (end == p) return 0;
    *out = v;
    return 1;
}

int tg_json_bool(const char *json, const char *key, int *out)
{
    const char *p = find_value(json, key);
    if (!p) return 0;
    if (strncmp(p, "true", 4) == 0)  { *out = 1; return 1; }
    if (strncmp(p, "false", 5) == 0) { *out = 0; return 1; }
    return 0;
}
