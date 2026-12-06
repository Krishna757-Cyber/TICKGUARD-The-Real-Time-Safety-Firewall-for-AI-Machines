/*
 * TICKGUARD Supervisor - process manager / watchdog / chaos injector.
 *
 *   - creates the shared memory and starts every other role as its own process
 *   - restarts any process that dies (AI planner after 500 ms, everything else after 100-200 ms)
 *   - injects the process-level faults from OUTSIDE the target process (SIGKILL), so no
 *     chaos code has to live inside the governor or the planner
 *   - runs the bounded CPU hog
 */
#include "tg_ipc.h"

#include <pthread.h>
#include <spawn.h>
#include <sys/mman.h>
#include <sys/wait.h>

extern char **environ;

enum { R_RECORDER, R_GATEWAY, R_ACTUATOR, R_GOVERNOR, R_SENSOR, R_PLANNER, R_COUNT };
static const char *const ROLE[R_COUNT] = { "recorder", "gateway", "actuator", "governor", "sensor", "planner" };
static const unsigned RESTART_DELAY_MS[R_COUNT] = { 200, 200, 100, 100, 100, 500 };

typedef struct {
    pid_t    pid;
    uint64_t next_start_ns;
    unsigned starts;
} child_t;

static volatile sig_atomic_t g_stop = 0;
static void on_signal(int sig) { (void)sig; g_stop = 1; }

static pid_t spawn_role(const char *self, const char *role)
{
    char *argv[3];
    argv[0] = (char *)self;
    argv[1] = (char *)role;
    argv[2] = NULL;
    pid_t pid = -1;
    int rc = posix_spawn(&pid, self, NULL, NULL, argv, environ);
    if (rc != 0) {
        tg_log("supervisor", "cannot start %s: %s", role, strerror(rc));
        return -1;
    }
    return pid;
}

int tg_supervisor_main(const char *self)
{
    tg_shm_t *shm = tg_shm_create();
    if (!shm) return 1;
    tg_set_priority(TG_PRIO_SUPERVISOR);
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    child_t c[R_COUNT];
    memset(c, 0, sizeof c);
    for (int i = 0; i < R_COUNT; i++) c[i].pid = -1;
    pid_t hog_pid = -1;

    tg_log("supervisor", "up (pid %d): starting %d roles from %s", (int)getpid(), R_COUNT, self);

    while (!g_stop) {
        const uint64_t now = tg_now_ns();

        /* ---- reap dead children and schedule restarts ---- */
        int st;
        pid_t p;
        while ((p = waitpid(-1, &st, WNOHANG)) > 0) {
            if (p == hog_pid) {
                hog_pid = -1;
                atomic_store_explicit(&shm->hog_active, 0u, memory_order_relaxed);
                tg_log("supervisor", "cpu hog finished");
                continue;
            }
            for (int i = 0; i < R_COUNT; i++) {
                if (c[i].pid != p) continue;
                c[i].pid = -1;
                c[i].next_start_ns = now + (uint64_t)RESTART_DELAY_MS[i] * 1000000ULL;
                if (WIFSIGNALED(st))
                    tg_log("supervisor", "%s (pid %d) killed by signal %d - restarting", ROLE[i], (int)p, WTERMSIG(st));
                else
                    tg_log("supervisor", "%s (pid %d) exited with %d - restarting", ROLE[i], (int)p, WEXITSTATUS(st));
                if (i == R_PLANNER)  atomic_fetch_add_explicit(&shm->ai_restarts, 1u, memory_order_relaxed);
                if (i == R_GOVERNOR) atomic_fetch_add_explicit(&shm->gov_restarts, 1u, memory_order_relaxed);
            }
        }

        /* ---- (re)start anything that is down ---- */
        for (int i = 0; i < R_COUNT; i++) {
            if (c[i].pid == -1 && now >= c[i].next_start_ns) {
                c[i].pid = spawn_role(self, ROLE[i]);
                c[i].next_start_ns = now + 1000000000ULL;          /* back-off if spawn itself failed */
                if (c[i].pid != -1) { c[i].starts++; tg_log("supervisor", "started %-8s pid %d", ROLE[i], (int)c[i].pid); }
                if (i == R_RECORDER || i == R_GATEWAY) tg_sleep_ms(100);   /* let evidence + telemetry come up first */
            }
        }

#if TG_FAULT_INJECTION
        /* ---- one-shot process faults (consumed here) ---- */
        const uint32_t f = atomic_load_explicit(&shm->fault_flags, memory_order_relaxed);
        if (f & TG_FAULT_AI_CRASH) {
            atomic_fetch_and_explicit(&shm->fault_flags, ~TG_FAULT_AI_CRASH, memory_order_relaxed);
            if (c[R_PLANNER].pid > 0) { tg_log("supervisor", "CHAOS: SIGKILL AI planner"); kill(c[R_PLANNER].pid, SIGKILL); }
        }
        if (f & TG_FAULT_GOV_KILL) {
            atomic_fetch_and_explicit(&shm->fault_flags, ~TG_FAULT_GOV_KILL, memory_order_relaxed);
            if (c[R_GOVERNOR].pid > 0) { tg_log("supervisor", "CHAOS: SIGKILL governor (actuator dead-man must stop the robot)"); kill(c[R_GOVERNOR].pid, SIGKILL); }
        }
        /* ---- bounded CPU hog ---- */
        if ((f & TG_FAULT_CPU_HOG) && hog_pid == -1) {
            if (sysconf(_SC_NPROCESSORS_ONLN) >= 2) {
                hog_pid = spawn_role(self, "hog");
                if (hog_pid != -1) {
                    atomic_store_explicit(&shm->hog_active, 1u, memory_order_relaxed);
                    tg_log("supervisor", "CHAOS: cpu hog started (pid %d, prio %d, max %d s)", (int)hog_pid, TG_PRIO_HOG, TG_HOG_MAX_SEC);
                }
            } else {
                atomic_fetch_and_explicit(&shm->fault_flags, ~TG_FAULT_CPU_HOG, memory_order_relaxed);
                tg_log("supervisor", "cpu hog refused: needs at least 2 CPUs");
            }
        }
#endif
        tg_sleep_ms(20);
    }

    tg_log("supervisor", "shutting down");
    for (int i = 0; i < R_COUNT; i++) if (c[i].pid > 0) kill(c[i].pid, SIGTERM);
    if (hog_pid > 0) kill(hog_pid, SIGTERM);
    tg_sleep_ms(300);
    shm_unlink(TG_SHM_NAME);
    return 0;
}

/* ---------------------------- CPU hog role ---------------------------------- */
static volatile int g_hog_run = 1;

static void *hog_thread(void *arg)
{
    (void)arg;
    tg_set_priority(TG_PRIO_HOG);
    volatile uint64_t x = 0;
    while (g_hog_run) x += 3;
    return NULL;
}

int tg_hog_main(void)
{
    tg_shm_t *shm = tg_shm_open_wait();
    if (!shm) return 1;
    long ncpu = sysconf(_SC_NPROCESSORS_ONLN);
    if (ncpu < 2) return 1;
    if (ncpu > 16) ncpu = 16;

    pthread_t th[16];
    int started = 0;
    for (long i = 0; i < ncpu; i++)
        if (pthread_create(&th[started], NULL, hog_thread, NULL) == 0) started++;

    tg_set_priority(TG_PRIO_HOG);
    const uint64_t t0 = tg_now_ns();
    while (tg_now_ns() - t0 < (uint64_t)TG_HOG_MAX_SEC * 1000000000ULL &&
           (atomic_load_explicit(&shm->fault_flags, memory_order_relaxed) & TG_FAULT_CPU_HOG))
        tg_sleep_ms(100);

    g_hog_run = 0;
    for (int i = 0; i < started; i++) pthread_join(th[i], NULL);
    atomic_fetch_and_explicit(&shm->fault_flags, ~TG_FAULT_CPU_HOG, memory_order_relaxed);
    return 0;
}
