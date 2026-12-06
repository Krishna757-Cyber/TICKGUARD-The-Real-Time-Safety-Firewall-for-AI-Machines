# Host-side checks. No QNX needed. Run:  make test   (or: make syntax)
CC     ?= gcc
CFLAGS  = -std=gnu11 -Wall -Wextra -O2 -g -fsanitize=address,undefined
RT      = ../runtime/qnx
CORE    = $(RT)/tg_policy.c $(RT)/tg_core.c $(RT)/tg_sha256.c $(RT)/tg_json.c

test: build/test_policy build/test_chain build/test_scenarios
	./build/test_policy && ./build/test_chain && ./build/test_scenarios
	@echo "ALL HOST TESTS PASSED"

build/%: %.c $(CORE) test_util.h
	@mkdir -p build
	$(CC) $(CFLAGS) -o $@ $< $(CORE) -lm

# Type/syntax check of the QNX-specific files against hand-written API stubs (NOT the real QNX headers).
# It catches typos, wrong struct fields and bad signatures in OUR code; it cannot prove the real qcc build.
syntax:
	@for f in main tg_util supervisor governor sensor planner actuator recorder gateway; do \
	  echo "syntax: $$f.c"; \
	  $(CC) -std=gnu11 -Wall -Wextra -fsyntax-only -D__QNX__ -D_GNU_SOURCE -Iqnx_stubs -I$(RT) $(RT)/$$f.c || exit 1; \
	done
	@echo "SYNTAX CHECK PASSED (against stubs)"

HOSTSIM_SRCS = host_sim.c qnx_stubs/stub_impl.c $(RT)/tg_util.c $(RT)/tg_policy.c $(RT)/tg_core.c \
               $(RT)/tg_sha256.c $(RT)/tg_json.c $(RT)/recorder.c $(RT)/gateway.c

# Real recorder + gateway on Linux/WSL, portable cores standing in for the QNX IPC processes.
host-sim: build/host-sim

build/host-sim: $(HOSTSIM_SRCS)
	@mkdir -p build
	$(CC) -std=gnu11 -Wall -Wextra -O2 -g -D__QNX__ -D_GNU_SOURCE -Iqnx_stubs -I$(RT) -o $@ $(HOSTSIM_SRCS) -lm

build/verify-host: verify_host.c qnx_stubs/stub_impl.c $(RT)/tg_util.c $(RT)/tg_policy.c $(RT)/tg_core.c $(RT)/tg_sha256.c $(RT)/tg_json.c $(RT)/recorder.c
	@mkdir -p build
	$(CC) -std=gnu11 -Wall -Wextra -O2 -D__QNX__ -D_GNU_SOURCE -Iqnx_stubs -I$(RT) -o $@ $^ -lm

# End-to-end protocol conformance test: starts host-sim, talks to the gateway over TCP, injects faults,
# validates every JSON line, cross-checks the C hash chain against Python's hashlib.
protocol-test: build/host-sim build/verify-host
	python3 protocol_test.py

clean:
	rm -rf build

.PHONY: test syntax host-sim protocol-test clean
