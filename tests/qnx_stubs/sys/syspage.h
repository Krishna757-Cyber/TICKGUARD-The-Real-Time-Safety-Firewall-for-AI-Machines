/* STUB of QNX <sys/syspage.h> - host syntax check only. */
#ifndef STUB_SYSPAGE_H
#define STUB_SYSPAGE_H
#include <stdint.h>
struct qtime_entry { uint64_t cycles_per_sec; };
extern struct qtime_entry *stub_qtime;
#define SYSPAGE_ENTRY(x) (stub_##x)
#endif
