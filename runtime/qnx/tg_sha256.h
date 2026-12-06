/* Minimal self-contained SHA-256 (FIPS 180-4). No external crypto library needed on the QNX target. */
#ifndef TG_SHA256_H
#define TG_SHA256_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint32_t h[8];
    uint64_t total_len;
    uint8_t  buf[64];
    size_t   buf_len;
} tg_sha256_t;

void tg_sha256_init(tg_sha256_t *s);
void tg_sha256_update(tg_sha256_t *s, const void *data, size_t len);
void tg_sha256_final(tg_sha256_t *s, uint8_t out[32]);
void tg_hex32(const uint8_t in[32], char out[65]);

#endif
