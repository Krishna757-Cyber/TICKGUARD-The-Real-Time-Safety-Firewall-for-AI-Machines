/*
 * TICKGUARD Incident Recorder - tamper-evident evidence log.
 *
 * Reads every governor decision from the lock-free ring (it can never slow the governor
 * down), plus fault / pedestrian / restart changes from shared memory, and appends them to
 * a SHA-256 hash-chained JSON-lines file. `tickguard verify <file>` proves it is intact.
 */
#include "tg_ipc.h"

#include <math.h>
#include <stdio.h>

typedef struct {
    FILE       *f;
    tg_chain_t  chain;
    uint64_t    idx;
    tg_shm_t   *shm;
} rec_t;

static void write_payload(rec_t *r, const char *payload, size_t plen)
{
    char line[1024];
    size_t n = tg_chain_seal(&r->chain, payload, plen, line, sizeof line);
    if (n == 0) return;
    fputs(line, r->f);
    r->idx++;
    tg_chain_publish(r->shm, r->chain.prev, r->chain.count);
}

static void note(rec_t *r, const char *name, const char *extra)
{
    char p[512];
    size_t n = tg_note_json(p, sizeof p, (int64_t)r->idx, tg_now_ns(), name, extra);
    if (n) write_payload(r, p, n);
}

int tg_recorder_main(void)
{
    rec_t r;
    memset(&r, 0, sizeof r);
    r.shm = tg_shm_open_wait();
    if (!r.shm) return 1;
    tg_set_priority(TG_PRIO_RECORDER);

    uint64_t bad = 0;
    int rc = tg_chain_verify_file(TG_LOG_PATH, &r.chain, &bad);
    int resumed = 0;
    if (rc == 0) {
        resumed = (r.chain.count > 0);
    } else if (rc == -1) {
        char bak[128];
        snprintf(bak, sizeof bak, "%s.corrupt.%lld", TG_LOG_PATH, (long long)time(NULL));
        rename(TG_LOG_PATH, bak);
        tg_log("recorder", "WARNING: existing log failed verification at line %llu - moved to %s, starting a new chain",
               (unsigned long long)bad, bak);
        tg_chain_init(&r.chain);
    } else {
        tg_chain_init(&r.chain);
    }
    r.idx = r.chain.count;

    r.f = fopen(TG_LOG_PATH, "a");
    if (!r.f) { perror("recorder: fopen"); return 1; }

    char extra[160];
    snprintf(extra, sizeof extra, "\"epoch_s\":%lld,\"resumed\":%d,\"version\":1", (long long)time(NULL), resumed);
    note(&r, "recorder_start", extra);
    fflush(r.f);
    tg_log("recorder", "up: prio %d, log %s (%s, %llu records)", TG_PRIO_RECORDER, TG_LOG_PATH,
           resumed ? "chain resumed" : "new chain", (unsigned long long)r.chain.count);

    uint64_t next = atomic_load_explicit(&r.shm->head, memory_order_acquire) + 1u;
    uint32_t last_faults = 0, last_ai_restarts = 0, last_gov_restarts = 0;
    int last_ped = 0;
    int32_t last_ped_mm = 0;
    uint64_t last_sync_ns = tg_now_ns();

    for (;;) {
        int wrote = 0, rr;
        tg_event_t ev;
        for (int burst = 0; burst < 256; burst++) {
            uint64_t seq = next;
            rr = tg_ring_read(r.shm, &next, &ev);
            if (rr == 0) break;
            if (rr == -1) { note(&r, "ring_overrun", "\"detail\":\"recorder fell behind; events were overwritten\""); wrote = 1; continue; }
            char p[512];
            size_t n = tg_event_json(&ev, seq, (int64_t)r.idx, p, sizeof p);
            if (n) write_payload(&r, p, n);
            wrote = 1;
        }

        /* control-plane changes (what the operator or chaos engine did) */
        const uint32_t faults = atomic_load_explicit(&r.shm->fault_flags, memory_order_relaxed);
        if (faults != last_faults) {
            char lst[256], ex[320];
            if (tg_fault_list_json(faults, lst, sizeof lst)) {
                snprintf(ex, sizeof ex, "\"flags\":%u,\"active\":%s", faults, lst);
                note(&r, "fault", ex);
                wrote = 1;
            }
            last_faults = faults;
        }
        const int ped = atomic_load_explicit(&r.shm->ped_active, memory_order_relaxed);
        const int32_t ped_mm = atomic_load_explicit(&r.shm->ped_pos_mm, memory_order_relaxed);
        if (ped != last_ped || (ped && ped_mm != last_ped_mm)) {
            char ex[96];
            snprintf(ex, sizeof ex, "\"active\":%d,\"pos_m\":%.3f", ped ? 1 : 0, (double)ped_mm / 1000.0);
            note(&r, "pedestrian", ex);
            last_ped = ped; last_ped_mm = ped_mm; wrote = 1;
        }
        const uint32_t air = atomic_load_explicit(&r.shm->ai_restarts, memory_order_relaxed);
        if (air != last_ai_restarts) {
            char ex[48]; snprintf(ex, sizeof ex, "\"count\":%u", air);
            note(&r, "ai_restart", ex); last_ai_restarts = air; wrote = 1;
        }
        const uint32_t gvr = atomic_load_explicit(&r.shm->gov_restarts, memory_order_relaxed);
        if (gvr != last_gov_restarts) {
            char ex[48]; snprintf(ex, sizeof ex, "\"count\":%u", gvr);
            note(&r, "governor_restart", ex); last_gov_restarts = gvr; wrote = 1;
        }

        if (wrote) fflush(r.f);
        const uint64_t now = tg_now_ns();
        if (now - last_sync_ns > 1000000000ULL) { fsync(fileno(r.f)); last_sync_ns = now; }
        tg_sleep_ms(5);
    }
}

/* `tickguard verify <file>` - prove the evidence log has not been edited. */
int tg_verify_main(const char *path)
{
    tg_chain_t c;
    uint64_t bad = 0;
    int rc = tg_chain_verify_file(path, &c, &bad);
    if (rc == 1) { printf("cannot open %s\n", path); return 3; }
    if (rc == -1) { printf("TAMPERED OR CORRUPT: hash chain breaks at line %llu of %s\n", (unsigned long long)bad, path); return 2; }
    printf("OK: %llu records, hash chain intact\nchain head: %s\n", (unsigned long long)c.count, c.prev);
    return 0;
}
