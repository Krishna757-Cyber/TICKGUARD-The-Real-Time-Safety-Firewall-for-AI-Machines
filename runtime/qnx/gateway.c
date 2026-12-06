/*
 * TICKGUARD Gateway - the NON-CRITICAL telemetry and test-harness link to the host.
 *
 *   QNX target  --TCP :9000, newline-delimited JSON-->  Node.js bridge --WebSocket--> browser
 *
 * It only READS governor status and decision events (lock-free ring), and can only set
 * simulation flags (fault injection, pedestrian). It has NO path to the actuator or the
 * governor's decision logic: a hung browser, a flooded socket or a crashed gateway cannot
 * delay or change a safety decision. Slow clients are dropped, never waited for.
 *
 * Protocol: see docs/PROTOCOL.md
 */
#include "tg_ipc.h"

#include <arpa/inet.h>
#include <fcntl.h>
#include <math.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/utsname.h>

#define MAX_CLIENTS 4
#define OUT_LIMIT   (768u * 1024u)

typedef struct {
    int     fd;
    char    in[2048];
    size_t  inlen;
    char   *out;
    size_t  outlen, outcap;
} client_t;

static void client_close(client_t *c)
{
    if (c->fd >= 0) close(c->fd);
    free(c->out);
    memset(c, 0, sizeof *c);
    c->fd = -1;
}

static int client_queue(client_t *c, const char *d, size_t n)
{
    if (c->fd < 0) return 0;
    if (c->outlen + n > OUT_LIMIT) return -1;
    if (c->outlen + n > c->outcap) {
        size_t nc = c->outcap ? c->outcap * 2 : 4096;
        while (nc < c->outlen + n) nc *= 2;
        char *p = realloc(c->out, nc);
        if (!p) return -1;
        c->out = p;
        c->outcap = nc;
    }
    memcpy(c->out + c->outlen, d, n);
    c->outlen += n;
    return 0;
}

static void broadcast(client_t *cl, const char *d, size_t n)
{
    for (int i = 0; i < MAX_CLIENTS; i++) {
        if (cl[i].fd < 0) continue;
        if (client_queue(&cl[i], d, n) != 0) {
            tg_log("gateway", "client %d too slow - dropped (the safety path never waits for the dashboard)", i);
            client_close(&cl[i]);
        }
    }
}

static void client_flush(client_t *c)
{
    if (c->fd < 0 || c->outlen == 0) return;
    ssize_t w = send(c->fd, c->out, c->outlen, 0);
    if (w > 0) {
        memmove(c->out, c->out + w, c->outlen - (size_t)w);
        c->outlen -= (size_t)w;
    } else if (w < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) {
        client_close(c);
    }
}

static void queue_str(client_t *c, const char *s) { client_queue(c, s, strlen(s)); }

/* ------------------------------ message builders ------------------------------ */
static void send_hello(client_t *c)
{
    struct utsname u;
    memset(&u, 0, sizeof u);
    uname(&u);
    char buf[1536];
    int n = snprintf(buf, sizeof buf,
        "{\"type\":\"hello\",\"protocol\":1,"
        "\"platform\":{\"sysname\":\"%s\",\"release\":\"%s\",\"machine\":\"%s\",\"node\":\"%s\"},"
        "\"policy\":{\"max_speed_mps\":%.2f,\"max_data_age_ms\":%.0f,\"max_sensor_age_ms\":%.0f,"
        "\"reaction_s\":%.3f,\"brake_decel_mps2\":%.2f,\"accel_mps2\":%.2f,\"margin_m\":%.2f,"
        "\"lease_ms\":%d,\"recover_ms\":%d,\"sensor_range_m\":%.1f,\"corridor_m\":%.1f,\"near_stop_m\":%.2f,"
        "\"caution_distance_m\":%.2f,\"cap_keepalive_ms\":%d,\"mode_caps_mps\":[%.1f,%.1f,%.1f,%.1f]},"
        "\"modes\":[\"NORMAL\",\"CAUTION\",\"RESTRICTED\",\"PROTECTIVE_STOP\"],"
        "\"faults\":[\"sensor_freeze\",\"ai_delay\",\"ai_malicious\",\"ai_blind\",\"ai_freeze\",\"ai_crash\",\"governor_kill\",\"cpu_hog\"],"
        "\"fault_injection\":%d}\n",
        u.sysname, u.release, u.machine, u.nodename,
        TG_MAX_SPEED_MPS, TG_MAX_DATA_AGE_MS, TG_MAX_SENSOR_AGE_MS, TG_REACTION_S, TG_BRAKE_DECEL_MPS2,
        TG_ACCEL_MPS2, TG_MARGIN_M, TG_LEASE_MS, TG_RECOVER_MS, TG_SENSOR_RANGE_M, TG_CORRIDOR_M,
        TG_NEAR_STOP_M, TG_CAUTION_DISTANCE_M, TG_CAP_KEEPALIVE_MS,
        tg_mode_cap(TG_MODE_NORMAL), tg_mode_cap(TG_MODE_CAUTION), tg_mode_cap(TG_MODE_RESTRICTED),
        tg_mode_cap(TG_MODE_PROTECTIVE_STOP), TG_FAULT_INJECTION);
    if (n > 0 && (size_t)n < sizeof buf) client_queue(c, buf, (size_t)n);
}

static size_t build_state(tg_shm_t *s, char *buf, size_t cap)
{
    const double m = 0.001;
    int n = snprintf(buf, cap,
        "{\"type\":\"state\",\"t_ms\":%.1f,"
        "\"robot\":{\"pos_m\":%.3f,\"speed_mps\":%.3f,\"target_mps\":%.3f,\"cap_mps\":%.3f,\"lease_left_ms\":%d,\"governor_alive\":%u},"
        "\"gov\":{\"mode\":\"%s\",\"sensor_age_ms\":%d,\"obstacle_m\":%.3f,\"allowed\":%u,\"clamped\":%u,\"rejected\":%u,"
        "\"last_decision_us\":%.2f,\"max_decision_us\":%.2f,\"ticks\":%llu},"
        "\"ped\":{\"active\":%d,\"pos_m\":%.3f},\"faults\":%u,\"ai_restarts\":%u,\"gov_restarts\":%u,\"hog_active\":%u}\n",
        (double)tg_now_ns() / 1e6,
        atomic_load(&s->act_pos_mm) * m, atomic_load(&s->act_speed_mms) * m, atomic_load(&s->act_target_mms) * m,
        atomic_load(&s->act_cap_mms) * m, (int)atomic_load(&s->act_lease_left_ms), (unsigned)atomic_load(&s->act_governor_alive),
        tg_mode_str((tg_mode_t)atomic_load(&s->gov_mode)), (int)atomic_load(&s->gov_sensor_age_ms),
        atomic_load(&s->gov_obstacle_mm) * m, (unsigned)atomic_load(&s->gov_allowed), (unsigned)atomic_load(&s->gov_clamped),
        (unsigned)atomic_load(&s->gov_rejected), (double)atomic_load(&s->gov_last_decision_ns) / 1000.0,
        (double)atomic_load(&s->gov_max_decision_ns) / 1000.0, (unsigned long long)atomic_load(&s->gov_ticks),
        (int)atomic_load(&s->ped_active), atomic_load(&s->ped_pos_mm) * m, (unsigned)atomic_load(&s->fault_flags),
        (unsigned)atomic_load(&s->ai_restarts), (unsigned)atomic_load(&s->gov_restarts), (unsigned)atomic_load(&s->hog_active));
    return (n > 0 && (size_t)n < cap) ? (size_t)n : 0;
}

/* Send the last `max` lines of the evidence log to one client, wrapped as {"type":"log",...}. */
static void send_log(client_t *c, int max)
{
    FILE *f = fopen(TG_LOG_PATH, "r");
    if (!f) { queue_str(c, "{\"type\":\"log_end\",\"lines\":0}\n"); return; }
    if (max < 1) max = 1;
    if (max > 5000) max = 5000;
    char line[2048];
    long total = 0;
    while (fgets(line, sizeof line, f)) total++;
    long skip = total > max ? total - max : 0, ln = 0, sent = 0;
    rewind(f);
    while (fgets(line, sizeof line, f)) {
        if (ln++ < skip) continue;
        size_t len = strlen(line);
        if (len < 2 || line[0] != '{') continue;
        static const char pre[] = "{\"type\":\"log\",";
        if (client_queue(c, pre, sizeof(pre) - 1) != 0 || client_queue(c, line + 1, len - 1) != 0) break;
        if (line[len - 1] != '\n') client_queue(c, "\n", 1);
        sent++;
    }
    fclose(f);
    char end[64];
    snprintf(end, sizeof end, "{\"type\":\"log_end\",\"lines\":%ld}\n", sent);
    queue_str(c, end);
}

/* ------------------------------ command handling ------------------------------ */
static void reply_ok(client_t *c, const char *cmd)
{
    char b[128];
    snprintf(b, sizeof b, "{\"type\":\"ack\",\"cmd\":\"%s\",\"ok\":true}\n", cmd);
    queue_str(c, b);
}

static void reply_err(client_t *c, const char *msg)
{
    char b[160];
    snprintf(b, sizeof b, "{\"type\":\"error\",\"msg\":\"%s\"}\n", msg);
    queue_str(c, b);
}

static void handle_line(client_t *c, tg_shm_t *shm, const char *line)
{
    char cmd[32];
    if (!tg_json_str(line, "cmd", cmd, sizeof cmd)) { reply_err(c, "missing cmd"); return; }

    if (strcmp(cmd, "ping") == 0) { queue_str(c, "{\"type\":\"pong\"}\n"); return; }
    if (strcmp(cmd, "get_log") == 0) {
        double mx = 500;
        tg_json_num(line, "max", &mx);
        send_log(c, (int)mx);
        return;
    }

#if TG_FAULT_INJECTION
    if (strcmp(cmd, "fault") == 0) {
        char name[32];
        int enable = 1;
        if (!tg_json_str(line, "name", name, sizeof name)) { reply_err(c, "missing name"); return; }
        tg_json_bool(line, "enable", &enable);
        int bit = tg_fault_from_name(name);
        if (bit < 0) { reply_err(c, "unknown fault"); return; }
        if (enable) atomic_fetch_or_explicit(&shm->fault_flags, 1u << bit, memory_order_relaxed);
        else        atomic_fetch_and_explicit(&shm->fault_flags, ~(1u << bit), memory_order_relaxed);
        reply_ok(c, cmd);
        return;
    }
    if (strcmp(cmd, "clear_faults") == 0) {
        atomic_store_explicit(&shm->fault_flags, 0u, memory_order_relaxed);
        reply_ok(c, cmd);
        return;
    }
    if (strcmp(cmd, "pedestrian") == 0) {
        int active = 1;
        double ahead = 4.0, pos = -1.0;
        tg_json_bool(line, "active", &active);
        tg_json_num(line, "ahead_m", &ahead);
        int have_pos = tg_json_num(line, "pos_m", &pos);
        if (active) {
            double robot = (double)atomic_load(&shm->act_pos_mm) / 1000.0;
            double p = have_pos ? pos : robot + ahead;
            p = fmod(p, TG_CORRIDOR_M);
            if (p < 0.0) p += TG_CORRIDOR_M;
            atomic_store_explicit(&shm->ped_pos_mm, (int32_t)(p * 1000.0), memory_order_relaxed);
        }
        atomic_store_explicit(&shm->ped_active, active ? 1 : 0, memory_order_relaxed);
        reply_ok(c, cmd);
        return;
    }
#endif
    reply_err(c, "unknown or disabled command");
}

static void client_read(client_t *c, tg_shm_t *shm)
{
    ssize_t n = recv(c->fd, c->in + c->inlen, sizeof(c->in) - c->inlen - 1, 0);
    if (n == 0) { client_close(c); return; }
    if (n < 0) {
        if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) client_close(c);
        return;
    }
    c->inlen += (size_t)n;
    c->in[c->inlen] = '\0';

    char *start = c->in, *nl;
    while ((nl = strchr(start, '\n')) != NULL) {
        *nl = '\0';
        if (nl > start) handle_line(c, shm, start);
        start = nl + 1;
    }
    size_t rest = c->inlen - (size_t)(start - c->in);
    memmove(c->in, start, rest);
    c->inlen = rest;
    if (c->inlen >= sizeof(c->in) - 1) client_close(c);        /* line too long: protocol violation */
}

/* ------------------------------------ main ------------------------------------ */
int tg_gateway_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;
    tg_set_priority(TG_PRIO_GATEWAY);
    signal(SIGPIPE, SIG_IGN);

    int lfd = socket(AF_INET, SOCK_STREAM, 0);
    if (lfd < 0) { perror("gateway: socket"); return 1; }
    int one = 1;
    setsockopt(lfd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in sa;
    memset(&sa, 0, sizeof sa);
    sa.sin_family = AF_INET;
    sa.sin_addr.s_addr = htonl(INADDR_ANY);
    sa.sin_port = htons(TG_GATEWAY_PORT);
    if (bind(lfd, (struct sockaddr *)&sa, sizeof sa) < 0) { perror("gateway: bind"); return 1; }
    if (listen(lfd, 4) < 0) { perror("gateway: listen"); return 1; }
    fcntl(lfd, F_SETFL, fcntl(lfd, F_GETFL, 0) | O_NONBLOCK);

    client_t cl[MAX_CLIENTS];
    for (int i = 0; i < MAX_CLIENTS; i++) { memset(&cl[i], 0, sizeof cl[i]); cl[i].fd = -1; }

    uint64_t next_ev = atomic_load_explicit(&shm->head, memory_order_acquire) + 1u;
    uint64_t last_state = 0, last_chain = 0;
    uint32_t last_faults = 0, last_ai_restarts = 0, last_gov_restarts = 0;

    tg_log("gateway", "up: prio %d, listening on TCP :%d (fault injection %s)", TG_PRIO_GATEWAY, TG_GATEWAY_PORT,
           TG_FAULT_INJECTION ? "ENABLED" : "disabled");

    for (;;) {
        struct pollfd pfd[1 + MAX_CLIENTS];
        int map[1 + MAX_CLIENTS], np = 0;
        pfd[np].fd = lfd; pfd[np].events = POLLIN; pfd[np].revents = 0; map[np] = -1; np++;
        for (int i = 0; i < MAX_CLIENTS; i++) {
            if (cl[i].fd < 0) continue;
            pfd[np].fd = cl[i].fd;
            pfd[np].events = POLLIN | (cl[i].outlen ? POLLOUT : 0);
            pfd[np].revents = 0;
            map[np] = i;
            np++;
        }
        poll(pfd, (nfds_t)np, 10);

        if (pfd[0].revents & POLLIN) {
            int fd = accept(lfd, NULL, NULL);
            if (fd >= 0) {
                int slot = -1;
                for (int i = 0; i < MAX_CLIENTS; i++) if (cl[i].fd < 0) { slot = i; break; }
                if (slot < 0) { close(fd); }
                else {
                    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
                    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
                    cl[slot].fd = fd;
                    send_hello(&cl[slot]);
                    tg_log("gateway", "client %d connected", slot);
                }
            }
        }
        for (int k = 1; k < np; k++) {
            client_t *c = &cl[map[k]];
            if (c->fd < 0) continue;
            if (pfd[k].revents & (POLLERR | POLLHUP | POLLNVAL)) { client_close(c); continue; }
            if (pfd[k].revents & POLLIN) client_read(c, shm);
        }

        /* decision / mode events from the governor's lock-free ring */
        for (int burst = 0; burst < 64; burst++) {
            tg_event_t ev;
            uint64_t seq = next_ev;
            int rr = tg_ring_read(shm, &next_ev, &ev);
            if (rr == 0) break;
            if (rr == -1) { static const char lost[] = "{\"type\":\"lost\"}\n"; broadcast(cl, lost, sizeof(lost) - 1); continue; }
            char p[512], out[600];
            size_t pn = tg_event_json(&ev, seq, -1, p, sizeof p);
            if (!pn) continue;
            int on = snprintf(out, sizeof out, "{\"type\":\"event\",%s}\n", p + 1);
            if (on > 0 && (size_t)on < sizeof out) broadcast(cl, out, (size_t)on);
        }

        const uint64_t now = tg_now_ns();
        if (now - last_state >= 50000000ULL) {                    /* 20 Hz robot/governor state */
            char b[1400];
            size_t n = build_state(shm, b, sizeof b);
            if (n) broadcast(cl, b, n);
            last_state = now;
        }
        if (now - last_chain >= 1000000000ULL) {                  /* evidence chain head, 1 Hz */
            char head[65]; uint64_t cnt;
            if (tg_chain_read(shm, head, &cnt)) {
                char b[200];
                int n = snprintf(b, sizeof b, "{\"type\":\"chain\",\"count\":%llu,\"head\":\"%s\"}\n", (unsigned long long)cnt, head);
                if (n > 0 && (size_t)n < sizeof b) broadcast(cl, b, (size_t)n);
            }
            last_chain = now;
        }

        const uint32_t faults = atomic_load_explicit(&shm->fault_flags, memory_order_relaxed);
        if (faults != last_faults) {
            char lst[256], b[400];
            if (tg_fault_list_json(faults, lst, sizeof lst)) {
                int n = snprintf(b, sizeof b, "{\"type\":\"fault\",\"t_ms\":%.3f,\"flags\":%u,\"active\":%s}\n", (double)now / 1e6, faults, lst);
                if (n > 0 && (size_t)n < sizeof b) broadcast(cl, b, (size_t)n);
            }
            last_faults = faults;
        }
        const uint32_t air = atomic_load_explicit(&shm->ai_restarts, memory_order_relaxed);
        if (air != last_ai_restarts) {
            char b[120]; int n = snprintf(b, sizeof b, "{\"type\":\"ai_restart\",\"t_ms\":%.3f,\"count\":%u}\n", (double)now / 1e6, air);
            if (n > 0) broadcast(cl, b, (size_t)n);
            last_ai_restarts = air;
        }
        const uint32_t gvr = atomic_load_explicit(&shm->gov_restarts, memory_order_relaxed);
        if (gvr != last_gov_restarts) {
            char b[120]; int n = snprintf(b, sizeof b, "{\"type\":\"governor_restart\",\"t_ms\":%.3f,\"count\":%u}\n", (double)now / 1e6, gvr);
            if (n > 0) broadcast(cl, b, (size_t)n);
            last_gov_restarts = gvr;
        }

        for (int i = 0; i < MAX_CLIENTS; i++) client_flush(&cl[i]);
    }
}
