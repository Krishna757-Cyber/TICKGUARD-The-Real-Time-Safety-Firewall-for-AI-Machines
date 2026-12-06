/* Unit tests: SHA-256, hash-chained log, tamper detection, event ring, JSON helpers. */
#include <stdlib.h>
#include <string.h>
#include "test_util.h"
#include "../runtime/qnx/tg_sha256.h"
#include "../runtime/qnx/tg_json.h"
#include "../runtime/qnx/tg_events.h"
#include "../runtime/qnx/tg_policy.h"

static void sha_hex(const char *s, char out[65])
{
    tg_sha256_t c; uint8_t d[32];
    tg_sha256_init(&c); tg_sha256_update(&c, s, strlen(s)); tg_sha256_final(&c, d); tg_hex32(d, out);
}

static tg_shm_t g_shm;

int main(void)
{
    char hex[65];
    /* NIST vectors */
    sha_hex("", hex);    CHECK(strcmp(hex, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855") == 0);
    sha_hex("abc", hex); CHECK(strcmp(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") == 0);
    sha_hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", hex);
    CHECK(strcmp(hex, "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1") == 0);
    /* incremental == one-shot, across the 64-byte block boundary */
    char big[1000]; for (int i = 0; i < 999; i++) big[i] = (char)('a' + i % 26); big[999] = 0;
    sha_hex(big, hex);
    { tg_sha256_t c; uint8_t d[32]; char h2[65]; tg_sha256_init(&c);
      for (int i = 0; i < 999; i += 7) tg_sha256_update(&c, big + i, (i + 7 <= 999) ? 7 : 999 - i);
      tg_sha256_final(&c, d); tg_hex32(d, h2); CHECK(strcmp(hex, h2) == 0); }

    /* build a log, verify it, then tamper with it */
    const char *path = "/tmp/tg_test_chain.jsonl";
    remove(path);
    tg_chain_t c; tg_chain_init(&c);
    FILE *f = fopen(path, "w");
    for (int i = 0; i < 50; i++) {
        tg_event_t e; memset(&e, 0, sizeof e);
        e.t_ns = 1000000ULL * (uint64_t)i; e.type = TG_EV_DECISION; e.cmd_seq = (uint32_t)i;
        e.verdict = (i % 5 == 0) ? TG_REJECT : TG_ALLOW; e.reason = (i % 5 == 0) ? TG_R_COMMAND_EXPIRED : TG_R_OK;
        e.requested_mps = 1.2f; e.granted_mps = 1.2f; e.decision_ns = 12345;
        char payload[512], line[1024];
        size_t pl = tg_event_json(&e, (uint64_t)i + 1, (int64_t)i, payload, sizeof payload);
        CHECK(pl > 0);
        size_t ll = tg_chain_seal(&c, payload, pl, line, sizeof line);
        CHECK(ll > 0);
        fputs(line, f);
    }
    fclose(f);
    tg_chain_t last; uint64_t bad = 0;
    CHECK(tg_chain_verify_file(path, &last, &bad) == 0);
    CHECK(last.count == 50 && strcmp(last.prev, c.prev) == 0);
    CHECK(tg_chain_verify_file("/tmp/does_not_exist.jsonl", &last, &bad) == 1);

    /* flip one character of one line */
    { FILE *g = fopen(path, "r+"); char line[1024]; long off = 0; int ln = 0;
      while (fgets(line, sizeof line, g)) { ln++; if (ln == 20) break; off = ftell(g); }
      char *p = strstr(line, "\"req\":1.200"); CHECK(p != NULL);
      fseek(g, off + (p - line) + 7, SEEK_SET); fputc('9', g); fclose(g); }
    CHECK(tg_chain_verify_file(path, &last, &bad) == -1 && bad == 20);

    /* deleting a line is also detected */
    remove(path);
    tg_chain_init(&c); f = fopen(path, "w");
    for (int i = 0; i < 10; i++) { char p[128], l[512]; int n = snprintf(p, sizeof p, "{\"i\":%d,\"ev\":\"x\"", i);
        CHECK(tg_chain_seal(&c, p, (size_t)n, l, sizeof l) > 0); fputs(l, f); }
    fclose(f);
    CHECK(tg_chain_verify_file(path, &last, &bad) == 0 && last.count == 10);
    { FILE *g = fopen(path, "r"); FILE *o = fopen("/tmp/tg_test_chain2.jsonl", "w"); char line[1024]; int ln = 0;
      while (fgets(line, sizeof line, g)) { ln++; if (ln != 4) fputs(line, o); } fclose(g); fclose(o); }
    CHECK(tg_chain_verify_file("/tmp/tg_test_chain2.jsonl", &last, &bad) == -1 && bad == 4);
    remove(path); remove("/tmp/tg_test_chain2.jsonl");

    /* event ring: ordering, no loss, overrun detection */
    memset(&g_shm, 0, sizeof g_shm);
    uint64_t next = 0; tg_event_t e, out; memset(&e, 0, sizeof e);
    CHECK(tg_ring_read(&g_shm, &next, &out) == 0);
    for (uint32_t i = 1; i <= 10; i++) { e.cmd_seq = i; tg_ring_publish(&g_shm, &e); }
    for (uint32_t i = 1; i <= 10; i++) { CHECK(tg_ring_read(&g_shm, &next, &out) == 1 && out.cmd_seq == i); }
    CHECK(tg_ring_read(&g_shm, &next, &out) == 0);
    uint64_t slow = 1;                                   /* a reader that never keeps up */
    for (uint32_t i = 11; i <= 3000; i++) { e.cmd_seq = i; tg_ring_publish(&g_shm, &e); }
    int lost = 0, got = 0;
    for (int k = 0; k < 5000; k++) { int r = tg_ring_read(&g_shm, &slow, &out); if (r == -1) lost++; else if (r == 1) got++; else break; }
    CHECK(lost >= 1 && got > 0 && out.cmd_seq == 3000);  /* skipped ahead, ended at newest */

    /* hash-chain head publish/read */
    char head[65], rd[65]; uint64_t cnt = 0;
    memset(head, 'a', 64); head[64] = 0;
    tg_chain_publish(&g_shm, head, 42);
    CHECK(tg_chain_read(&g_shm, rd, &cnt) == 1 && cnt == 42 && strcmp(rd, head) == 0);

    /* JSON helpers */
    char s[32]; double n; int b;
    const char *j = "{\"cmd\":\"fault\",\"name\":\"ai_delay\", \"enable\": true,\"ahead_m\": 4.5}";
    CHECK(tg_json_str(j, "cmd", s, sizeof s) && strcmp(s, "fault") == 0);
    CHECK(tg_json_str(j, "name", s, sizeof s) && strcmp(s, "ai_delay") == 0);
    CHECK(tg_json_bool(j, "enable", &b) && b == 1);
    CHECK(tg_json_num(j, "ahead_m", &n) && n == 4.5);
    CHECK(!tg_json_str(j, "missing", s, sizeof s));
    CHECK(tg_fault_from_name("cpu_hog") == 7 && tg_fault_from_name("nope") == -1);
    char fl[128]; CHECK(tg_fault_list_json(TG_FAULT_AI_DELAY | TG_FAULT_CPU_HOG, fl, sizeof fl) > 0);
    CHECK(strcmp(fl, "[\"ai_delay\",\"cpu_hog\"]") == 0);
    TEST_SUMMARY("test_chain");
}
