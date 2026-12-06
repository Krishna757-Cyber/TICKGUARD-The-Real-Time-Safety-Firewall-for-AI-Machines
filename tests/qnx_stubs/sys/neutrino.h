/* STUB of the QNX <sys/neutrino.h> API used by TICKGUARD - ONLY for a host-side syntax/type check.
 * Signatures are written from the QNX documentation; this is NOT the real header. */
#ifndef STUB_NEUTRINO_H
#define STUB_NEUTRINO_H
#include <stdint.h>
#include <signal.h>
#include <string.h>
#include <time.h>
#include <errno.h>
#ifndef EOK
#define EOK 0
#endif
#define ND_LOCAL_NODE 0
#define _NTO_SIDE_CHANNEL 0x40000000
#define SIGEV_PULSE_PRIO_INHERIT (-1)
#define _PULSE_CODE_MINAVAIL 0
#define _PULSE_CODE_MAXAVAIL 127
#define _PULSE_CODE_DISCONNECT (-33)
#define SIGEV_PULSE_INIT(e, coid, prio, code, val) \
    do { memset((e), 0, sizeof(*(e))); (void)(coid); (void)(prio); (void)(code); (void)(val); } while (0)
struct _pulse {
    uint16_t type; uint16_t subtype; int8_t code; uint8_t zero[3];
    union sigval value; int32_t scoid;
};
struct _msg_info {
    int32_t nd; int32_t srcnd; pid_t pid; int32_t tid; int32_t chid; int32_t scoid; int32_t coid;
    int32_t msglen; int32_t srcmsglen; int32_t dstmsglen; int16_t priority; int16_t flags; uint32_t reserved;
};
int ChannelCreate(unsigned flags);
int ConnectAttach(uint32_t nd, pid_t pid, int chid, unsigned index, int flags);
int ConnectDetach(int coid);
int MsgSend(int coid, const void *smsg, int sbytes, void *rmsg, int rbytes);
int MsgReceive(int chid, void *msg, int bytes, struct _msg_info *info);
int MsgReply(int rcvid, int status, const void *msg, int bytes);
int MsgError(int rcvid, int error);
int MsgSendPulse(int coid, int priority, int code, int value);
uint64_t ClockCycles(void);
#endif
