/*
 * TICKGUARD - shared memory layout and decision-event ring.
 *
 * Design rules:
 *   - The GOVERNOR is the only producer of the event ring (single writer, no locks).
 *   - Any number of readers (recorder, gateway) keep their own cursor and never write.
 *   - A slow or dead reader can never block the governor: old events are simply overwritten.
 *   - Everything here is plain C11 atomics + POD structs, so it is testable on a normal host.
 */
#ifndef TG_EVENTS_H
#define TG_EVENTS_H

#include <stdatomic.h>
#include <stdint.h>
#include <string.h>

/* ---- fault-injection / chaos flags (test harness, set via the gateway) ---- */
#define TG_FAULT_SENSOR_FREEZE (1u << 0) /* sensor gateway stops sampling (perception freeze)  */
#define TG_FAULT_AI_DELAY      (1u << 1) /* AI answers ~300 ms late (stale basis data)          */
#define TG_FAULT_AI_MALICIOUS  (1u << 2) /* AI asks for 3.0 m/s (over the hard limit)           */
#define TG_FAULT_AI_BLIND      (1u << 3) /* AI perception fails: believes the path is clear     */
#define TG_FAULT_AI_FREEZE     (1u << 4) /* AI link lost: AI sends nothing                      */
#define TG_FAULT_AI_CRASH      (1u << 5) /* one-shot: supervisor SIGKILLs the AI process        */
#define TG_FAULT_GOV_KILL      (1u << 6) /* one-shot: supervisor SIGKILLs the governor          */
#define TG_FAULT_CPU_HOG       (1u << 7) /* supervisor starts a bounded CPU hog (prio above AI) */
#define TG_FAULT_COUNT         8

typedef enum { TG_EV_DECISION = 1, TG_EV_MODE = 2 } tg_event_type_t;

typedef struct {
    uint64_t t_ns;          /* CLOCK_MONOTONIC when the governor produced the event */
    uint32_t type;          /* tg_event_type_t */
    uint32_t cmd_seq;       /* AI command sequence number (decision events)        */
    int32_t  verdict;       /* tg_verdict_t                                         */
    int32_t  reason;        /* tg_reason_t                                          */
    int32_t  mode;          /* operating mode AFTER the event                       */
    int32_t  prev_mode;     /* operating mode BEFORE the event (mode events)        */
    float    requested_mps;
    float    granted_mps;
    float    basis_age_ms;
    float    sensor_age_ms;
    float    obstacle_m;
    float    stopping_m;
    uint32_t decision_ns;   /* measured governor decision latency (ClockCycles)     */
    uint32_t reserved;
} tg_event_t;

typedef struct {
    _Atomic uint64_t seq_a;  /* written first by the producer  */
    tg_event_t       ev;
    _Atomic uint64_t seq_b;  /* written last by the producer   */
} tg_slot_t;

#define TG_RING_SLOTS 1024u  /* must be a power of two */
#define TG_SHM_MAGIC  0x54475348u /* 'TGSH' */

typedef struct {
    uint32_t magic;
    uint32_t version;

    /* control inputs (gateway -> others) */
    _Atomic uint32_t fault_flags;
    _Atomic int32_t  ped_active;
    _Atomic int32_t  ped_pos_mm;

    /* supervisor */
    _Atomic uint32_t ai_restarts;
    _Atomic uint32_t gov_restarts;
    _Atomic uint32_t hog_active;

    /* sensor gateway publishes the "camera view" the AI uses (untrusted copy) */
    _Atomic uint32_t sen_seq;
    _Atomic int32_t  sen_obstacle_mm;

    /* actuator publishes the robot state (millimetres, mm/s) */
    _Atomic int32_t  act_pos_mm;
    _Atomic int32_t  act_speed_mms;
    _Atomic int32_t  act_target_mms;
    _Atomic int32_t  act_cap_mms;
    _Atomic int32_t  act_lease_left_ms;
    _Atomic uint32_t act_governor_alive;

    /* governor publishes status */
    _Atomic uint32_t gov_mode;
    _Atomic int32_t  gov_sensor_age_ms;
    _Atomic int32_t  gov_obstacle_mm;
    _Atomic uint32_t gov_allowed;
    _Atomic uint32_t gov_clamped;
    _Atomic uint32_t gov_rejected;
    _Atomic uint32_t gov_last_decision_ns;
    _Atomic uint32_t gov_max_decision_ns;
    _Atomic uint64_t gov_ticks;

    /* recorder publishes the head of the hash chain (seqlock protected) */
    _Atomic uint32_t chain_seq;
    _Atomic uint64_t chain_count;
    char             chain_head[65];

    /* decision event ring */
    _Atomic uint64_t head; /* sequence number of the last published event (0 = none) */
    tg_slot_t        slots[TG_RING_SLOTS];
} tg_shm_t;

/* ---- ring: single producer ------------------------------------------------ */
static inline void tg_ring_publish(tg_shm_t *shm, const tg_event_t *ev)
{
    uint64_t seq = atomic_load_explicit(&shm->head, memory_order_relaxed) + 1u;
    tg_slot_t *s = &shm->slots[seq & (TG_RING_SLOTS - 1u)];
    atomic_store_explicit(&s->seq_a, seq, memory_order_relaxed);
    atomic_thread_fence(memory_order_release);
    s->ev = *ev;
    atomic_store_explicit(&s->seq_b, seq, memory_order_release);
    atomic_store_explicit(&shm->head, seq, memory_order_release);
}

/* ---- ring: any number of readers ------------------------------------------
 * Returns  1 = event copied to *out and *next advanced
 *          0 = nothing new
 *         -1 = events were lost (overwritten); *next advanced, call again           */
static inline int tg_ring_read(tg_shm_t *shm, uint64_t *next, tg_event_t *out)
{
    uint64_t head = atomic_load_explicit(&shm->head, memory_order_acquire);
    if (*next == 0u) *next = 1u;
    if (*next > head) return 0;
    if (head - *next >= TG_RING_SLOTS) {       /* fell too far behind */
        *next = head - (TG_RING_SLOTS / 2u);
        return -1;
    }
    tg_slot_t *s = &shm->slots[*next & (TG_RING_SLOTS - 1u)];
    uint64_t b = atomic_load_explicit(&s->seq_b, memory_order_acquire);
    if (b != *next) {
        if (b > *next) { *next = b; return -1; }
        return 0;
    }
    tg_event_t copy = s->ev;
    atomic_thread_fence(memory_order_acquire);
    uint64_t a = atomic_load_explicit(&s->seq_a, memory_order_relaxed);
    if (a != *next) { (*next)++; return -1; }  /* overwritten while we were copying */
    *out = copy;
    (*next)++;
    return 1;
}

/* ---- hash-chain head (recorder writes, gateway reads) --------------------- */
static inline void tg_chain_publish(tg_shm_t *shm, const char head_hex[65], uint64_t count)
{
    uint32_t q = atomic_load_explicit(&shm->chain_seq, memory_order_relaxed);
    atomic_store_explicit(&shm->chain_seq, q + 1u, memory_order_release); /* odd = writing */
    memcpy(shm->chain_head, head_hex, 65);
    atomic_store_explicit(&shm->chain_count, count, memory_order_relaxed);
    atomic_store_explicit(&shm->chain_seq, q + 2u, memory_order_release);
}

static inline int tg_chain_read(tg_shm_t *shm, char head_hex[65], uint64_t *count)
{
    for (int tries = 0; tries < 8; tries++) {
        uint32_t q1 = atomic_load_explicit(&shm->chain_seq, memory_order_acquire);
        if (q1 & 1u) continue;
        memcpy(head_hex, shm->chain_head, 65);
        *count = atomic_load_explicit(&shm->chain_count, memory_order_relaxed);
        atomic_thread_fence(memory_order_acquire);
        uint32_t q2 = atomic_load_explicit(&shm->chain_seq, memory_order_relaxed);
        if (q1 == q2) { head_hex[64] = '\0'; return 1; }
    }
    return 0;
}

#endif /* TG_EVENTS_H */
