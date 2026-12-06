/*
 * TICKGUARD - JSON formatting, hash-chained incident log, and tiny JSON field readers.
 * Pure C (no QNX dependency) so it can be unit-tested on a normal host.
 *
 * Log line format (one JSON object per line):
 *   <payload>,"prev":"<64 hex>","hash":"<64 hex>"}
 *   hash = SHA-256( prev_hex_string || payload )
 * Editing, deleting or re-ordering ANY line breaks every hash after it.
 */
#ifndef TG_JSON_H
#define TG_JSON_H

#include <stddef.h>
#include <stdint.h>

#include "tg_events.h"

typedef struct {
    char     prev[65];  /* hash of the previous record (64 zeros for the first) */
    uint64_t count;     /* number of records sealed so far                       */
} tg_chain_t;

/* Event -> JSON payload WITHOUT the closing brace. idx < 0 omits the "i" field.
 * Returns payload length, or 0 if the buffer is too small. */
size_t tg_event_json(const tg_event_t *ev, uint64_t n, int64_t idx, char *buf, size_t cap);

/* Free-form note payload (also without closing brace): {"i":..,"t_ms":..,"ev":"<name>"[,<extra>] */
size_t tg_note_json(char *buf, size_t cap, int64_t idx, uint64_t t_ns, const char *name, const char *extra);

/* ["ai_delay","cpu_hog"] style list of the faults set in `flags`. */
size_t tg_fault_list_json(uint32_t flags, char *buf, size_t cap);
const char *tg_fault_name(int bit);
int tg_fault_from_name(const char *name); /* returns bit index or -1 */

void   tg_chain_init(tg_chain_t *c);
/* Seals payload into out as a full log line (with trailing "\n"). Returns length or 0. */
size_t tg_chain_seal(tg_chain_t *c, const char *payload, size_t plen, char *out, size_t cap);
/* Verifies a whole log file. Returns 0 = intact, 1 = file missing, -1 = tampered/corrupt
 * (*bad_line = 1-based line number). On return 0 `last` holds the chain head. */
int    tg_chain_verify_file(const char *path, tg_chain_t *last, uint64_t *bad_line);

/* Very small JSON field readers for flat objects (no escapes, no nesting). */
int tg_json_str(const char *json, const char *key, char *out, size_t n);
int tg_json_num(const char *json, const char *key, double *out);
int tg_json_bool(const char *json, const char *key, int *out);

#endif
