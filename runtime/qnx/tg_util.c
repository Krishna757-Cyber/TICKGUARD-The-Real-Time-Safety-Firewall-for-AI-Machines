/* TICKGUARD QNX helpers: time, logging, priorities, timers, name lookup, shared memory. */
#include "tg_ipc.h"

#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>

#ifdef __QNX__
#include <sys/syspage.h>
#endif

uint64_t tg_now_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}

/* ClockCycles() is the cheapest high-resolution timestamp on QNX (a CPU cycle counter). */
uint64_t tg_cycles(void)
{
#ifdef __QNX__
    return ClockCycles();
#else
    return tg_now_ns();
#endif
}

uint64_t tg_cycles_to_ns(uint64_t cycles)
{
#ifdef __QNX__
    static double cps = 0.0;
    if (cps == 0.0) cps = (double)SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    return (uint64_t)((double)cycles * 1e9 / cps);
#else
    return cycles;
#endif
}

void tg_log(const char *role, const char *fmt, ...)
{
    va_list ap;
    fprintf(stderr, "[%10.3f] %-10s ", (double)tg_now_ns() / 1e9, role);
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    fputc('\n', stderr);
    fflush(stderr);
}

int tg_set_priority(int prio)
{
    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    sp.sched_priority = prio;
    int rc = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (rc != 0) {
        fprintf(stderr, "warning: cannot set SCHED_FIFO priority %d: %s (run as root)\n", prio, strerror(rc));
        return -1;
    }
    return 0;
}

void tg_sleep_ms(unsigned ms)
{
    struct timespec ts;
    ts.tv_sec = ms / 1000u;
    ts.tv_nsec = (long)(ms % 1000u) * 1000000L;
    while (nanosleep(&ts, &ts) == -1 && errno == EINTR) { }
}

/* Periodic timer that delivers a PULSE to `chid` - the QNX-native way to get a tick. */
int tg_start_timer(int chid, unsigned period_ms, int code, timer_t *tid_out)
{
    int coid = ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) return -1;

    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, code, 0);
    timer_t tid;
    if (timer_create(CLOCK_MONOTONIC, &ev, &tid) == -1) return -1;

    struct itimerspec its;
    its.it_value.tv_sec = period_ms / 1000u;
    its.it_value.tv_nsec = (long)(period_ms % 1000u) * 1000000L;
    its.it_interval = its.it_value;
    if (timer_settime(tid, 0, &its, NULL) == -1) return -1;
    if (tid_out) *tid_out = tid;
    return 0;
}

int tg_connect_name(const char *name, int tries, unsigned wait_ms)
{
    for (int i = 0; tries <= 0 || i < tries; i++) {
        int coid = name_open(name, 0);
        if (coid != -1) return coid;
        tg_sleep_ms(wait_ms);
    }
    return -1;
}

int tg_send_pulse(int coid, int code, int value)
{
    /* SIGEV_PULSE_PRIO_INHERIT: the pulse carries the sender's priority. Never blocks. */
    return MsgSendPulse(coid, SIGEV_PULSE_PRIO_INHERIT, code, value);
}

static tg_shm_t *map_shm(int fd)
{
    void *p = mmap(NULL, sizeof(tg_shm_t), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    close(fd);
    return (p == MAP_FAILED) ? NULL : (tg_shm_t *)p;
}

tg_shm_t *tg_shm_create(void)
{
    shm_unlink(TG_SHM_NAME);
    int fd = shm_open(TG_SHM_NAME, O_RDWR | O_CREAT | O_EXCL, 0666);
    if (fd == -1) { perror("shm_open(create)"); return NULL; }
    if (ftruncate(fd, (off_t)sizeof(tg_shm_t)) == -1) { perror("ftruncate"); close(fd); return NULL; }
    tg_shm_t *shm = map_shm(fd);
    if (!shm) { perror("mmap"); return NULL; }
    memset(shm, 0, sizeof(*shm));
    shm->magic = TG_SHM_MAGIC;
    shm->version = 1;
    memset(shm->chain_head, '0', 64);
    /* Fail closed: until the governor publishes, anything reading the status sees PROTECTIVE_STOP, not NORMAL. */
    atomic_store_explicit(&shm->gov_mode, (uint32_t)TG_MODE_PROTECTIVE_STOP, memory_order_relaxed);
    atomic_store_explicit(&shm->gov_sensor_age_ms, 99999, memory_order_relaxed);
    return shm;
}

tg_shm_t *tg_shm_open_wait(void)
{
    for (int i = 0; i < 200; i++) {           /* wait up to ~10 s for the supervisor to create it */
        int fd = shm_open(TG_SHM_NAME, O_RDWR, 0666);
        if (fd != -1) {
            tg_shm_t *shm = map_shm(fd);
            if (shm && shm->magic == TG_SHM_MAGIC) return shm;
        }
        tg_sleep_ms(50);
    }
    fprintf(stderr, "cannot open shared memory %s (is the supervisor running?)\n", TG_SHM_NAME);
    return NULL;
}
