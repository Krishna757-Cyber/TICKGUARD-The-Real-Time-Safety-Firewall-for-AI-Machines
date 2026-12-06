/* Host-only stand-ins for the QNX kernel calls, so the REAL recorder.c / gateway.c / tg_util.c can run
 * on Linux for protocol development ("host-sim"). None of the QNX IPC calls are ever reached in that mode. */
#include <time.h>
#include <errno.h>
#include <sys/neutrino.h>
#include <sys/dispatch.h>
#include <sys/syspage.h>

static struct qtime_entry g_qtime = { 1000000000ULL };
struct qtime_entry *stub_qtime = &g_qtime;

int ChannelCreate(unsigned f) { (void)f; errno = ENOSYS; return -1; }
int ConnectAttach(uint32_t nd, pid_t p, int c, unsigned i, int f) { (void)nd; (void)p; (void)c; (void)i; (void)f; errno = ENOSYS; return -1; }
int ConnectDetach(int c) { (void)c; return -1; }
int MsgSend(int c, const void *s, int sb, void *r, int rb) { (void)c; (void)s; (void)sb; (void)r; (void)rb; errno = ENOSYS; return -1; }
int MsgReceive(int c, void *m, int b, struct _msg_info *i) { (void)c; (void)m; (void)b; (void)i; errno = ENOSYS; return -1; }
int MsgReply(int r, int s, const void *m, int b) { (void)r; (void)s; (void)m; (void)b; return -1; }
int MsgError(int r, int e) { (void)r; (void)e; return -1; }
int MsgSendPulse(int c, int p, int code, int v) { (void)c; (void)p; (void)code; (void)v; errno = ENOSYS; return -1; }
uint64_t ClockCycles(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint64_t)t.tv_sec * 1000000000ULL + (uint64_t)t.tv_nsec; }
name_attach_t *name_attach(dispatch_t *d, const char *p, unsigned f) { (void)d; (void)p; (void)f; return 0; }
int name_detach(name_attach_t *a, unsigned f) { (void)a; (void)f; return -1; }
int name_open(const char *n, int f) { (void)n; (void)f; return -1; }
int name_close(int fd) { (void)fd; return -1; }
