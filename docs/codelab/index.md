# Codelab: Build an Expiring-Lease Safety Governor on QNX with Message Passing and Pulses

- **Duration**: 45–60 minutes
- **Target platform**: QNX SDP 8.0 (`QEMU x86_64` quick-start image, toolchain `qcc -Vgcc_ntox86_64`)
- **Host companion**: Node.js 20+ (`bridge/` + `dashboard/`)
- **Category**: Robotics & Medical · Real-Time Safety Control
- **License**: MIT ([`LICENSE`](../../LICENSE))

---

## Overview

Autonomous motion planners make decisions based on neural inference or search that can stall, crash, ignore obstacles, or compute speeds from stale sensor frames. Instead of trusting the AI planner with direct actuator access, this codelab walks through building **TICKGUARD** — a multi-process QNX Neutrino safety firewall where:

1. An **untrusted AI planner** (`SCHED_FIFO` priority `20`) proposes desired speeds over QNX message passing (`MsgSend`).
2. An independent **Safety Governor** (`SCHED_FIFO` priority `60`, locked in memory with `mlockall`) checks timestamps it captured itself and grants at most a **250 ms expiring movement lease**.
3. An **Actuator controller** (`SCHED_FIFO` priority `45`) receives non-blocking pulses (`MsgSendPulse`) and runs a **dead-man brake** whenever either the AI lease or the governor's 10 ms keepalive ceiling goes silent.
4. A **Lock-Free Shared-Memory Ring** feeds a **Hash-Chained Recorder** (`SCHED_FIFO` priority `36`) and non-critical **TCP Gateway** (`SCHED_FIFO` priority `38`) so telemetry and forensic logging never delay safety decisions.

### What You Will Learn

- Service discovery across isolated QNX processes with `name_attach()` / `name_open()`
- Synchronous priority-inheriting request/reply control using `ChannelCreate`, `MsgSend`, `MsgReceive`, and `MsgReply`
- Non-blocking downstream actuation via `MsgSendPulse` (`SIGEV_PULSE_PRIO_INHERIT`)
- Periodic deterministic loops using POSIX `timer_create` + `SIGEV_PULSE_INIT`
- Priority stratification (`SCHED_FIFO` priorities `60 > 50 > 45 > 40 > 38 > 36 > 35 > 20`) to survive CPU starvation
- Lock-free single-writer atomic rings (`tg_shm_t`) and browser/CLI SHA-256 chain verification

---

## Prerequisites & Environment Notes

Before starting, ensure you have:

1. **For QNX Target Build & Run**: Ubuntu 22.04/24.04 (or Windows 11 + WSL2) with **QNX SDP 8.0** installed in `~/qnx800` and the QEMU quick-start package `com.qnx.qnx800.quickstart.qemu`. See [`docs/QNX_SETUP.md`](../QNX_SETUP.md).
2. **For Host Relay & Dashboard**: Node.js 20+, npm workspaces (`packages/protocol`, `bridge`, `dashboard`), and Chromium/Chrome (optional for Playwright e2e).

> [!NOTE]
> **Verification Status Note**: This repository's TypeScript workspaces, host fixtures, WebCrypto SHA-256 verifier (`200` records), `588`-decision policy audit, and Chromium UI suites were run and verified on the current Windows development host. Commands marked **`[NOT RUN ON THIS MACHINE — requires QNX SDP 8.0 / Linux host]`** require a QNX SDP 8.0 or Linux/WSL2 `gcc` environment and were verified up to source inspection against the documented QNX headers.

---

## Step 1 — Understand the Expiring-Lease Safety Boundary (5 min)

Read [`runtime/qnx/tg_policy.h`](../../runtime/qnx/tg_policy.h) and [`runtime/qnx/tg_policy.c`](../../runtime/qnx/tg_policy.c). Notice that the safety core contains zero QNX headers or OS dependencies, making the exact governor logic unit-testable on any host.

Look closely at [`tg_evaluate`](../../runtime/qnx/tg_policy.c#L54-L98):

1. Malformed (`!isfinite(v) || v < 0`) or over-limit (`v > 1.5 m/s`) speed requests are immediately rejected (`speed_over_hard_limit`).
2. A stop command (`requested_speed_mps == 0.0`) is always honoured (`stop_accepted`), even inside `PROTECTIVE_STOP` (fail-safe asymmetry).
3. In `PROTECTIVE_STOP`, all non-zero requests are rejected (`protective_stop_active`).
4. Temporal freshness checks look up `basis_age_ms` and `sensor_age_ms` **inside the governor's own ring history** (`tg_gov_on_command` in [`tg_core.c`](../../runtime/qnx/tg_core.c#L32-L72)) — the planner only sends a sensor sequence integer (`basis_sensor_seq`), never a self-reported age.
5. Stopping envelope checks ensure $v \cdot t_r + \frac{v^2}{2a} + d_{\text{margin}} \le d_{\text{obstacle}}$ and enforce the current mode cap (`NORMAL`: `1.5`, `CAUTION`: `1.0`, `RESTRICTED`: `0.4`, `PROTECTIVE_STOP`: `0.0`). Any speed below `0.05 m/s` becomes a `reject` (`obstacle_inside_stopping_envelope`) and revokes the movement lease (`lease_mms = 0`).

### Checkpoint 1 — Run the Node/TypeScript 588-Decision Audit & Fixture Chain Check

Run this command at the repository root (actually run & observed on this machine):

```bash
npm --workspace=dashboard run test -- test/replayAndEvidence.test.ts
```

**Observed output on this repository:**

```text
 ✓ test/replayAndEvidence.test.ts (7 tests)
 Test Files  1 passed (1)
      Tests  7 passed (7)
```

This verifies that the TypeScript re-derivation of `tg_evaluate` matches all **588** real decisions in [`docs/sample_capture.ndjson`](../sample_capture.ndjson) with **0 mismatches**, and that the browser `crypto.subtle` SHA-256 chain verifier matches all **200** records in [`docs/sample_evidence_log.jsonl`](../sample_evidence_log.jsonl) ending at head `d30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd`.

---

## Step 2 — Run Pure-C Host Unit & Protocol Conformance Tests (10 min)

> `[NOT RUN ON THIS MACHINE — requires gcc, make, and python3 on Linux / WSL2 / macOS]`

In [`tests/Makefile`](../../tests/Makefile), the pure-C safety files (`tg_policy.c`, `tg_core.c`, `tg_sha256.c`, `tg_json.c`) compile cleanly with AddressSanitizer and UndefinedBehaviorSanitizer, and [`runtime/qnx/*.c`](../../runtime/qnx/) syntax-check against the hand-written API stubs in `tests/qnx_stubs/`:

```bash
make -C tests test
make -C tests syntax
make -C tests protocol-test
```

**Expected output (from [`tests/Makefile`](../../tests/Makefile)):**

```text
ALL HOST TESTS PASSED
SYNTAX CHECK PASSED (against stubs)
```

---

## Step 3 — Explore QNX Primitives in the Runtime (15 min)

Instead of putting everything into threads inside one memory space, [`main.c`](../../runtime/qnx/main.c#L40-L62) uses multi-personality dispatch (`tickguard [supervisor|governor|sensor|planner|actuator|recorder|gateway|hog]`) launched by [`supervisor.c`](../../runtime/qnx/supervisor.c#L32-L96) via `posix_spawn()`.

> **Concept Box 1 — `name_attach` & `name_open` ([`governor.c`](../../runtime/qnx/governor.c#L59), [`tg_util.c`](../../runtime/qnx/tg_util.c#L92-L100))**
> On QNX, `name_attach(NULL, "tickguard.governor", 0)` registers a local path `/dev/name/local/tickguard.governor` bound to a newly created message channel (`att->chid`). When `planner` or `sensor` crashes and restarts, it calls `name_open("tickguard.governor", 0)` in a bounded retry loop (`tg_connect_name`) — zero hard-coded PIDs or sockets are needed between safety processes. Remember to handle `_IO_CONNECT` with `MsgReply(rcvid, EOK, NULL, 0)` on the server ([`governor.c#L117-L120`](../../runtime/qnx/governor.c#L117-L120)) so clients opening the name succeed immediately!

> **Concept Box 2 — Synchronous Priority-Inheriting `MsgSend` / `MsgReceive` / `MsgReply` ([`governor.c`](../../runtime/qnx/governor.c#L75-L179))**
> Both `sensor` (`TG_MSG_SENSOR`) and `planner` (`TG_MSG_CMD`) communicate upstream to `governor` via synchronous `MsgSend()`. In [`tg_governor_main`](../../runtime/qnx/governor.c#L138-L154), the governor records CPU cycles (`tg_cycles()`), runs `tg_gov_on_command()`, dispatches downstream actuator pulses, stops the cycle timer before `MsgReply()`, and **only after `MsgReply()`** writes event telemetry to shared memory (`tg_ring_publish`). Because QNX message passing natively implements priority inheritance and replies come before logging, bookkeeping never inflates control response latency.

> **Concept Box 3 — Non-Blocking `MsgSendPulse` Downstream ([`tg_util.c`](../../runtime/qnx/tg_util.c#L102-L106), [`actuator.c`](../../runtime/qnx/actuator.c#L49-L57))**
> A safety authority at priority `60` must **never block** waiting on a slower downstream receiver (`actuator` at priority `45`). Instead, `to_actuator()` sends lightweight 1-word fixed pulses via `MsgSendPulse(coid, SIGEV_PULSE_PRIO_INHERIT, code, value)`: `TG_PULSE_LEASE` (`granted_mps` in mm/s, or `0` to revoke immediately) and `TG_PULSE_CAP` (published every 10 ms). If `actuator` lags, queued pulses coalesce cleanly in kernel queues without stalling the governor.

> **Concept Box 4 — Periodic Timers as Pulses ([`tg_util.c`](../../runtime/qnx/tg_util.c#L73-L90))**
> Real-time loops avoid signal handlers (`SIGALRM` interrupts / POSIX signals). Instead, `tg_start_timer()` attaches a side-channel connection (`ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0)`) and initializes a pulse event (`SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, code, 0)`) passed to `timer_create(CLOCK_MONOTONIC, ...)`. The governor blocks on one unified `MsgReceive()` loop handling timer ticks (`rcvid == 0, TG_PULSE_TICK`), sensor messages, AI commands, and client disconnects (`_PULSE_CODE_DISCONNECT`).

> **Concept Box 5 — `SCHED_FIFO` Priority Design ([`tg_ipc.h`](../../runtime/qnx/tg_ipc.h#L47-L54))**
> Fixed priorities guarantee deterministic preemption on QNX Neutrino:
> `governor (60) > sensor (50) > actuator (45) > supervisor (40) > gateway (38) > recorder (36) > hog (35) > planner (20)`.
> When chaos fault `cpu_hog` spawns priority `35` busy loops across all cores ([`supervisor.c#L137-L169`](../../runtime/qnx/supervisor.c#L137-L169)), the AI planner (`20`) is intentionally starved of CPU while telemetry (`38`), recorder (`36`), actuator (`45`), sensor (`50`), and governor (`60`) continue executing on schedule.

> **Concept Box 6 — Lock-Free Shared-Memory Ring ([`tg_events.h`](../../runtime/qnx/tg_events.h#L57-L166), [`tg_util.c`](../../runtime/qnx/tg_util.c#L115-L145))**
> Shared memory (`/tickguard_shm`, mapped via `shm_open` + `ftruncate` + `mmap`) isolates safety from telemetry. The governor is the **single writer** into the 1024-slot power-of-two ring (`tg_ring_publish`) using C11 `seq_a` (pre-write) and `seq_b` (`memory_order_release`) sequence stamps. Readers (`recorder`, `gateway`) inspect `seq_b` before copying and re-check `seq_a` after `memory_order_acquire`, detecting torn reads (`return -1`) without locks or mutexes that could trigger priority inversion.

---

## Step 4 — Cross-Compile with `qcc` and Boot QNX 8.0 in QEMU (10 min)

> `[NOT RUN ON THIS MACHINE — requires QNX SDP 8.0 installed in ~/qnx800]`

Build the QNX x86_64 ELF binary using [`runtime/qnx/Makefile`](../../runtime/qnx/Makefile):

```bash
source ~/qnx800/qnxsdp-env.sh
which qcc && qcc -V
cd runtime/qnx
make clean && make          # runs: qcc -Vgcc_ntox86_64 -std=gnu11 -O2 -Wall -Wextra -D_QNX_SOURCE ...
file tickguard
```

Start the QNX 8.0 QEMU VM (Terminal 1) and deploy (Terminal 2):

```bash
# Terminal 1
cd ~/qnx800/images/qemu/qemu
mkqnximage --run

# Terminal 2
cd ~/qnx800/images/qemu/qemu
TARGET_IP=$(mkqnximage --getip)
cd ~/tickguard/runtime/qnx
make deploy TARGET_IP=$TARGET_IP
ssh root@$TARGET_IP /tmp/tickguard
```

### Checkpoint 4 — Verify QNX Process Tree & Registered Names

> `[NOT RUN ON THIS MACHINE — inspect in a second QNX shell while /tmp/tickguard runs]`

```sh
uname -a
pidin -p tickguard
ls /dev/name/local
```

**Expected output:**
- `uname -a` identifies `QNX` `8.0.0` `x86pc`.
- `pidin -p tickguard` displays the supervisor and all child processes (`recorder`, `gateway`, `actuator`, `governor`, `sensor`, `planner`) at priorities matching `tg_ipc.h`.
- `ls /dev/name/local` contains `tickguard.governor` and `tickguard.actuator`.

---

## Step 5 — Trigger Real Chaos Faults & Observe Dead-Man Protection (10 min)

> `[NOT RUN ON THIS MACHINE — run against live QEMU target IP]`

Open two shells or send fault commands directly to TCP port `9000` using [`scripts/send.sh`](../../scripts/send.sh):

```bash
# 1. AI blindness + obstacle within braking envelope
scripts/send.sh $TARGET_IP '{"cmd":"fault","name":"ai_blind","enable":true}'
scripts/send.sh $TARGET_IP '{"cmd":"pedestrian","active":true,"ahead_m":3.0}'

# 2. Clear faults cleanly
scripts/send.sh $TARGET_IP '{"cmd":"clear_faults"}'
scripts/send.sh $TARGET_IP '{"cmd":"pedestrian","active":false}'

# 3. Kill the real-time governor process via SIGKILL (dead-man proof)
scripts/send.sh $TARGET_IP '{"cmd":"fault","name":"governor_kill","enable":true}'
```

Look closely at what happens on QNX during #3:
1. Supervisor sees `TG_FAULT_GOV_KILL` in shared memory and calls `kill(gov_pid, SIGKILL)` ([`supervisor.c#L105-L108`](../../runtime/qnx/supervisor.c#L105-L108)).
2. Because `TG_PULSE_CAP` stops arriving, the actuator's dead-man check (`now_ns - cap_last_ns >= 150 ms` in [`tg_core.c#L145-L152`](../../runtime/qnx/tg_core.c#L145-L152)) immediately drives `target` to `0.0` and decelerates smoothly.
3. After `100 ms` (`RESTART_DELAY_MS[R_GOVERNOR]`), supervisor respawns `tickguard governor` via `posix_spawn()`, and the new governor calls `tg_gov_init()` — booting fail-closed in **`PROTECTIVE_STOP`**.

---

## Step 6 — Start the Node.js Bridge & React/Three.js Command Center (10 min)

Build and test the host stack cleanly (actually executed & observed on this machine):

```bash
npm install
npm run typecheck
npm run build
npm test
```

**Observed output on this repository:**
- `@tickguard/protocol`, `@tickguard/bridge`, `@tickguard/dashboard`: `typecheck` and `vite build` exited `0`.
- `@tickguard/bridge`: `17 passed | 1 skipped` (`hostsim.integration.test.ts` skipped on Windows without `tests/build/host-sim`).
- `@tickguard/dashboard`: `27 passed` across `7` test files (`noHardcodedPolicy.test.ts`, `store.test.ts`, `selectors.test.ts`, `mission.test.tsx`, `analyticsAndChaos.test.tsx`, `replayAndEvidence.test.tsx`, `ui.test.tsx`).

Run the Playwright browser e2e verification suite (actually run on this machine against local TCP fixtures in `dashboard/e2e/`):

```bash
npm --workspace=dashboard run test:e2e
```

**Observed output:** `4 passed` (`analyticsAndChaos.spec.ts`, `foundation.spec.ts`, `mission.spec.ts`, `replayAndEvidence.spec.ts`).

To connect live to your QNX target in QEMU (`TARGET_IP` from Step 4):

```bash
TG_TARGET=$TARGET_IP:9000 PORT=8787 npm run dev:bridge
npm run dev:dashboard
```

Verify in the browser header:
- Top bar status reads `QNX 8.0.0 · x86pc · ...` and the red `NOT RUNNING ON QNX — HOST SIMULATION` banner disappears cleanly.

---

## Step 7 — Verify Cryptographic Hash Chain & Tamper Detection (5 min)

In [`recorder.c`](../../runtime/qnx/recorder.c#L20-L28), every log line is formatted via `tg_chain_seal()` ([`tg_json.c#L108-L117`](../../runtime/qnx/tg_json.c#L108-L117)):

```text
hash_n = SHA-256( prev_hex_(n-1) + raw_payload_n )     (genesis prev_0 = 64 x "0")
```

### Checkpoint 7 — Verify the Bundled Sample Evidence Fixture

Run the offline verifier against the captured 200-record sample fixture (actually run & observed on this machine):

```bash
node --input-type=module -e "import { readFileSync } from 'node:fs'; import { verifyChain } from './scripts/verify-log.mjs'; console.log(verifyChain(readFileSync('docs/sample_evidence_log.jsonl', 'utf8')));"
```

*(On Linux/macOS/WSL2 or QNX you can run directly: `node scripts/verify-log.mjs docs/sample_evidence_log.jsonl` or on QNX `/tmp/tickguard verify /tmp/tickguard_incidents.jsonl`.)*

**Observed output:**

```text
{
  ok: true,
  records: 200,
  head: 'd30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd'
}
```

In the dashboard **Evidence Vault** (`/evidence`), click **Fetch log (max 5000)** to run the identical check via WebCrypto (`crypto.subtle`), then test the local-copy **Tamper Demo** (`Flip a field`, `Delete a record`, `Reorder two records`) to verify broken line detection.

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| `name_open("tickguard.governor")` fails repeatedly | `/dev/name` global/local namespace service (`gns`) not started on QNX image | Verify `ls /dev/name/local`; start `gns &` before `/tmp/tickguard` if custom image omits it |
| `qcc` reports undefined socket symbols or `-lsocket` missing | Variant library linkage mismatch in `runtime/qnx/Makefile` | Edit `LDLIBS` in [`runtime/qnx/Makefile`](../../runtime/qnx/Makefile#L23) (drop or keep `-lsocket`) |
| `MsgSendPulse` fails with `EINVAL` on `SIGEV_PULSE_PRIO_INHERIT` | Specific SDP image kernel policy for pulse priority inheritance | In [`tg_util.c#L105`](../../runtime/qnx/tg_util.c#L105), pass `getprio(0)` instead of `SIGEV_PULSE_PRIO_INHERIT` |
| `ftruncate` fails on `/tickguard_shm` | Target QNX image configuration uses `shm_ctl` for contiguous/sized shared memory | Replace `ftruncate` with `shm_ctl(fd, SHMCTL_PHYS \| SHMCTL_ANON, ...)` in [`tg_util.c#L120`](../../runtime/qnx/tg_util.c#L120) |
| `warning: cannot set SCHED_FIFO priority` | Binary not invoked as `root` or user without `PROCMGR_AID_PRIORITY` | Run `/tmp/tickguard` as `root` on QEMU quick-start image |
| Bridge stays `LINK LOST` reaching QEMU | QEMU networking / firewall blocks `TARGET_IP:9000` from Windows host into WSL2 | Run `bridge/` inside the same WSL2 Ubuntu shell as QEMU, or forward port `9000` |
| Red banner `NOT RUNNING ON QNX` visible | Connected to `host-sim` or Linux dev fixture (`sysname !== "QNX"`) | Point `TG_TARGET` to real QNX QEMU `TARGET_IP:9000` instead of `scripts/hostsim.sh` |

---

## What You Learned

- Why **trust isolation** requires placing untrusted AI inference at lower `SCHED_FIFO` priority (`20`) and never allowing downstream logging (`36`) or gateway telemetry (`38`) to block real-time safety enforcement (`60` / `45`).
- How **Temporal Command Leasing** turns time itself (`CLOCK_MONOTONIC` sample ages verified by the governor) into a hard safety boundary paired with independent dead-man braking.
- How **lock-free shared memory (`seq_a`/`seq_b`) + cryptographic SHA-256 hash chaining** lets you build live 3D observability, sub-second incident replay, and zero-mismatch policy auditing without adding contention or blocking delays to the QNX real-time path.
