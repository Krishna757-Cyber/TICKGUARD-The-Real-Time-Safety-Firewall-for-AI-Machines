# TICKGUARD runtime - build for QNX SDP 8.0 with qcc.
#
#   source ~/qnx800/qnxsdp-env.sh
#   make                         # x86_64 (QEMU quick-start image)
#   make ARCH=aarch64le          # Raspberry Pi 5 / aarch64 targets
#   make deploy TARGET_IP=192.168.x.y
#   make host-tests              # portable-logic tests (any Linux/macOS host with gcc)
#
ARCH      ?= x86_64
TARGET_IP ?=

ifeq ($(ARCH),x86_64)
QVARIANT = gcc_ntox86_64
else ifeq ($(ARCH),aarch64le)
QVARIANT = gcc_ntoaarch64le
else
$(error Unsupported ARCH '$(ARCH)': use x86_64 or aarch64le)
endif

CC       = qcc -V$(QVARIANT)
CFLAGS  ?= -std=gnu11 -O2 -Wall -Wextra -D_QNX_SOURCE
# libsocket is part of the QNX network stack library set; drop it from LDLIBS if your SDP links sockets from libc.
LDLIBS  ?= -lm -lsocket

SRCS = main.c tg_util.c tg_policy.c tg_core.c tg_sha256.c tg_json.c \
       supervisor.c governor.c sensor.c planner.c actuator.c recorder.c gateway.c
OBJS = $(SRCS:.c=.o)
BIN  = tickguard

all: $(BIN)

$(BIN): $(OBJS)
	$(CC) $(CFLAGS) -o $@ $(OBJS) $(LDLIBS)

%.o: %.c tg_ipc.h tg_core.h tg_events.h tg_json.h tg_policy.h tg_sha256.h
	$(CC) $(CFLAGS) -c $< -o $@

deploy: $(BIN)
	@test -n "$(TARGET_IP)" || (echo "usage: make deploy TARGET_IP=<qnx target ip>"; exit 1)
	scp $(BIN) root@$(TARGET_IP):/tmp/$(BIN)
	@echo "deployed. On the target:  /tmp/$(BIN)"

host-tests:
	$(MAKE) -C ../../tests test

clean:
	rm -f $(OBJS) $(BIN)

.PHONY: all deploy host-tests clean
