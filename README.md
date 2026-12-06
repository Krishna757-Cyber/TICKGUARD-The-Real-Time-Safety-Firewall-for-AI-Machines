# TICKGUARD — Real-Time Safety Firewall for AI Machines

[![License: MIT](https://img.shields.io/badge/License-MIT-2de2e6.svg)](LICENSE)
[![Target: QNX SDP 8.0 QEMU x86\_64](https://img.shields.io/badge/QNX%20SDP-8.0%20(qcc%20gcc__ntox86__64)-A78BFA.svg)](docs/QNX_SETUP.md)
[![Bridge Tests](https://img.shields.io/badge/bridge%20vitest-17%20passed%20(1%20hostsim%20skipped)-34F5A1.svg)](bridge/)
[![Dashboard Tests](https://img.shields.io/badge/dashboard%20tests-27%20unit%20%7C%204%20Playwright%20e2e-34F5A1.svg)](dashboard/)
[![Category: Robotics & Medical](https://img.shields.io/badge/Category-Robotics%20%26%20Medical-FF8A3D.svg)](docs/DEVPOST.md)

> **AI proposes. QNX decides whether it is still safe to execute.**

## 20-Second Pitch

AI motion planners are good at choosing *what* trajectory looks right, but give no real-time guarantee of *when* an answer arrives or whether perception stayed fresh. On an autonomous hospital delivery robot, a 300 ms stale plan, frozen sensor, or crashed planner leaves the drive system dangerously unguarded. **TICKGUARD** places an independent **QNX SDP 8.0** safety governor (`SCHED_FIFO` priority 60) between the untrusted AI planner (priority 20) and the actuator (priority 45): every motion command only earns an expiring **250 ms movement lease**, fails closed on stale or late data via priority-inheriting QNX message passing and non-blocking pulses, and seals every decision into a tamper-evident **SHA-256 hash chain** replayable in a Command Center UI.

> [!IMPORTANT]
> **Prototype disclaimer.** All thresholds in [`tg_policy.h`](runtime/qnx/tg_policy.h#L13-L28) (`1.5 m/s`, `150 ms`, `120 ms`, `0.30 m`, `250 ms`) are illustrative demonstration parameters, **not** validated medical or robotics safety limits. This project makes no claim of ISO 26262 or IEC 62304 certification. QEMU timings illustrate relative priority behaviour rather than real-hardware guarantees.

---

## Core Safety Properties

- **Temporal Command Leasing**: Every approved command grants a 250 ms lease (`TG_LEASE_MS`); decisions evaluate the age of the exact sensor sequence cited (`basis_age_ms`), measured inside the governor from trusted timestamps so the planner cannot falsify age ([`tg_core.c`](runtime/qnx/tg_core.c#L32-L72)).
- **Independent Stopping Envelope**: Every 10 ms tick, the governor publishes a continuous speed ceiling from trusted sensor distance ($d_{\text{stop}} = v \cdot t_r + \frac{v^2}{2a} + d_{\text{margin}}$), whether or not the AI is speaking ([`tg_policy.c`](runtime/qnx/tg_policy.c#L36-L52), [`governor.c`](runtime/qnx/governor.c#L84-L109)).
- **Dead-Man Chain**: Silent AI $\rightarrow$ lease expires in 250 ms; crashed/killed governor $\rightarrow$ actuator keepalive (`TG_CAP_KEEPALIVE_MS = 150 ms`) expires and brakes independently ([`tg_core.c`](runtime/qnx/tg_core.c#L137-L163), [`actuator.c`](runtime/qnx/actuator.c#L38-L61)).
- **Fail-Closed Operating Ladder**: Boots in `PROTECTIVE_STOP` (`NORMAL → CAUTION → RESTRICTED → PROTECTIVE_STOP`); escalations are immediate, while de-escalation requires `1000 ms` per tier ([`tg_policy.c`](runtime/qnx/tg_policy.c#L107-L138)).
- **Process-Level Isolation & Watchdog**: Supervisor spawns all six roles (`recorder`, `gateway`, `actuator`, `governor`, `sensor`, `planner`) via `posix_spawn`, recovers killed processes, and injects external faults (`SIGKILL`, CPU hog) only when built with `-DTG_FAULT_INJECTION=1` ([`supervisor.c`](runtime/qnx/supervisor.c#L32-L169)).
- **Tamper-Evident Audit & Replay**: Lock-free event ring feeds [`recorder.c`](runtime/qnx/recorder.c#L37-L127) to write `/tmp/tickguard_incidents.jsonl` chained via SHA-256, verified either via `tickguard verify <file>`, [`scripts/verify-log.mjs`](scripts/verify-log.mjs), or in-browser WebCrypto alongside an independent policy audit ([`policyAudit.ts`](dashboard/src/utils/policyAudit.ts)).

---

## Architecture Diagram

```mermaid
flowchart LR
  subgraph Trusted["Trusted Real-Time Safety Base (QNX SCHED_FIFO >= 45)"]
    SEN["sensor (prio 50, 50 Hz)"] -->|"MsgSend TG_MSG_SENSOR"| GOV["governor (prio 60, 10 ms timer pulse)"]
    GOV -->|"MsgSendPulse LEASE / CAP (non-blocking)"| ACT["actuator (prio 45, 100 Hz dead-man)"]
  end

  subgraph Untrusted["Untrusted & Faultable Planner"]
    AI["planner (prio 20, 10 Hz)"] -->|"MsgSend TG_MSG_CMD (basis_seq, req_mps)"| GOV
    GOV -->|"MsgReply (verdict, granted, lease_ms)"| AI
    HOG["hog chaos load (prio 35)"] -.->|"starves prio 20 on >2 CPUs"| AI
  end

  subgraph Telemetry["Lock-Free Evidence & Host Relay (Never Blocks Safety)"]
    GOV -->|"atomic seqlock publish"| SHM["POSIX shm /tickguard_shm (lock-free ring)"]
    ACT -->|"position, speed, lease_left"| SHM
    SHM --> REC["recorder (prio 36) -> SHA-256 JSONL"]
    SHM --> GW["gateway (prio 38) TCP :9000 NDJSON"]
    GW --> BR["bridge/ Node.js relay (:8787 WS + /api)"]
    BR --> UI["dashboard/ Command Center (React + R3F)"]
  end

  SUP["supervisor (prio 40): posix_spawn + SIGKILL chaos"] -.->|"spawns / monitors"| GOV
  SUP -.->|"spawns / kills"| AI
```

---

## Repository Layout

| Path | Purpose | Status on This Windows Dev Host |
|---|---|---|
| [`runtime/qnx/`](runtime/qnx/) | C11 QNX SDP 8.0 binary (`tickguard`, `qcc -Vgcc_ntox86_64`) | Source ready; **`qcc` build & QEMU run require QNX SDP 8.0 host (not run here)** |
| [`tests/`](tests/) | Pure C policy/chain/scenario suite + QNX header stubs + `host-sim` | `gcc`/`make` unavailable on this machine (not run here) |
| [`packages/protocol/`](packages/protocol/) | Strict shared TypeScript wire types & `REASON_TEXT` | Built & typechecked (`tsc`) |
| [`bridge/`](bridge/) | Node 20+ TCP→WebSocket relay, command firewall, `/api/sessions` | Built, typechecked, `17 passed \| 1 skipped` (host-sim integration skipped) |
| [`dashboard/`](dashboard/) | React 18 + Three.js Command Center (Mission, Analytics, Chaos, Replay, Evidence, Proof) | Built offline, `27` Vitest unit tests + `4` Playwright e2e specs passed |
| [`docs/codelab/index.md`](docs/codelab/index.md) | 45–60 min hands-on QNX IPC & leasing tutorial | Complete |
| [`docs/DEVPOST.md`](docs/DEVPOST.md) | Hackathon submission narrative (with evidence placeholders flagged) | Complete |
| [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md) | Second-by-second 2:50 demo script + recording checklist | Complete |
| [`docs/SUBMISSION_CHECKLIST.md`](docs/SUBMISSION_CHECKLIST.md) | Unchecked hackathon verification checklist | Complete |

---

## Quick Starts

### Quick Start A — QNX SDP 8.0 in QEMU (`x86_64`, toolchain `qcc -Vgcc_ntox86_64`)

> [!NOTE]
> These commands require an Ubuntu/WSL2 host with **QNX SDP 8.0** installed in `~/qnx800` and the QEMU quick-start package (`com.qnx.qnx800.quickstart.qemu`). They have **not** been executed on this Windows workstation; see [`docs/QNX_SETUP.md`](docs/QNX_SETUP.md) and [`docs/qnx-evidence/README.md`](docs/qnx-evidence/README.md).

```bash
# 1. Source QNX SDP 8.0 environment and compile tickguard for QEMU x86_64
source ~/qnx800/qnxsdp-env.sh
cd runtime/qnx && make          # invokes qcc -Vgcc_ntox86_64 -std=gnu11 ... -> ./tickguard

# 2. Boot QNX 8.0 QEMU target (terminal 1)
cd ~/qnx800/images/qemu/qemu && mkqnximage --run

# 3. Deploy & run on QNX (terminal 2)
TARGET_IP=$(mkqnximage --getip)
cd ~/tickguard/runtime/qnx && make deploy TARGET_IP=$TARGET_IP
ssh root@$TARGET_IP /tmp/tickguard
```

On the QNX terminal, verify live OS primitives and hash-chained logs:

```sh
uname -a
pidin -p tickguard
ls /dev/name/local
/tmp/tickguard verify /tmp/tickguard_incidents.jsonl
```

Connect the host Node.js bridge + Command Center to the QEMU target:

```bash
npm ci
TG_TARGET=$TARGET_IP:9000 PORT=8787 npm run dev:bridge
npm run dev:dashboard
```

*(On Windows PowerShell: `$env:TG_TARGET="$TARGET_IP`:9000"; $env:PORT="8787"; npm run dev:bridge`.)*

### Quick Start B — Local Host Verification (Bridge + Dashboard + Fixture Proofs)

All Node/TypeScript builds, unit tests, fixture checks, and Chromium e2e suites below were executed directly on this repository:

```bash
# 1. Clean-install workspace dependencies from package-lock.json
npm ci

# 2. Build shared protocol, bridge, and dashboard + run TypeScript strict checks
npm run typecheck
npm run build

# 3. Verify 200-record evidence hash chain & run Vitest unit suites (bridge + dashboard)
node scripts/verify-log.mjs docs/sample_evidence_log.jsonl
npm test

# 4. Run Chromium Playwright e2e suite (uses local TCP fixture when tests/build/host-sim is absent)
npm --workspace=dashboard run test:e2e

# 5. C host unit & protocol suite (run on Linux/WSL2 with gcc + python3)
make -C tests test
make -C tests syntax
make -C tests protocol-test
```

---

## QNX Evidence Table (Verified Source References)

Every claim of QNX usage maps directly to [`runtime/qnx/`](runtime/qnx/):

| QNX Technology / Primitive | Exact File & Line Range | Function(s) | Purpose in Safety Architecture |
|---|---|---|---|
| **Name Registration (`name_attach` / `name_open` / `name_detach`)** | [`governor.c`](runtime/qnx/governor.c#L29-L60), [`governor.c#L184`](runtime/qnx/governor.c#L184), [`actuator.c#L23-L24`](runtime/qnx/actuator.c#L23-L24), [`sensor.c#L53`](runtime/qnx/sensor.c#L53), [`planner.c#L40`](runtime/qnx/planner.c#L40), [`tg_util.c#L92-L100`](runtime/qnx/tg_util.c#L92-L100) | `tg_governor_main`, `to_actuator`, `tg_actuator_main`, `tg_sensor_main`, `tg_planner_main`, `tg_connect_name` | Resolves `tickguard.governor` and `tickguard.actuator` dynamically across isolated processes using `/dev/name/local`, tolerating process restarts |
| **Synchronous Priority-Inheriting IPC (`ChannelCreate`, `MsgReceive`, `MsgSend`, `MsgReply`, `MsgError`)** | [`governor.c#L75-L182`](runtime/qnx/governor.c#L75-L182), [`actuator.c#L33-L65`](runtime/qnx/actuator.c#L33-L65), [`sensor.c#L15-L59`](runtime/qnx/sensor.c#L15-L59), [`planner.c#L44-L48`](runtime/qnx/planner.c#L44-L48) | `tg_governor_main`, `tg_actuator_main`, `tg_sensor_main`, `tg_planner_main` | Handles `_IO_CONNECT`, `_IO_MAX` system messages, `TG_MSG_SENSOR`, and `TG_MSG_CMD` with automatic client reply before event-ring bookkeeping |
| **Non-Blocking Pulses (`MsgSendPulse`, `SIGEV_PULSE_PRIO_INHERIT`)** | [`tg_util.c#L102-L106`](runtime/qnx/tg_util.c#L102-L106), [`governor.c#L89`](runtime/qnx/governor.c#L89), [`governor.c#L142`](runtime/qnx/governor.c#L142), [`actuator.c#L49-L57`](runtime/qnx/actuator.c#L49-L57) | `tg_send_pulse`, `to_actuator`, `tg_actuator_main` | Sends `TG_PULSE_CAP` (every 10 ms) and `TG_PULSE_LEASE` without ever blocking the governor on downstream state |
| **Pulse-Driven Periodic Timers (`timer_create`, `CLOCK_MONOTONIC`, `SIGEV_PULSE_INIT`)** | [`tg_util.c#L73-L90`](runtime/qnx/tg_util.c#L73-L90), [`governor.c#L62-L63`](runtime/qnx/governor.c#L62-L63), [`actuator.c#L25`](runtime/qnx/actuator.c#L25), [`sensor.c#L17`](runtime/qnx/sensor.c#L17) | `tg_start_timer` | Delivers 10 ms governor ticks, 10 ms actuator ticks, and 20 ms sensor ticks straight into process channels |
| **Strict Real-Time Priorities (`SCHED_FIFO`)** | [`tg_ipc.h#L47-L54`](runtime/qnx/tg_ipc.h#L47-L54), [`tg_util.c#L51-L62`](runtime/qnx/tg_util.c#L51-L62) | `tg_set_priority` | Enforces priority order: governor `60` > sensor `50` > actuator `45` > supervisor `40` > gateway `38` > recorder `36` > CPU hog `35` > AI planner `20` |
| **Cycle-Accurate Decision Latency (`ClockCycles()`, `SYSPAGE_ENTRY(qtime)`)** | [`tg_util.c#L20-L38`](runtime/qnx/tg_util.c#L20-L38), [`governor.c#L138-L145`](runtime/qnx/governor.c#L138-L145) | `tg_cycles`, `tg_cycles_to_ns`, `tg_governor_main` | Measures governor evaluation + actuator pulse dispatch directly in CPU cycles before `MsgReply` |
| **Page-Fault Immunity (`mlockall`)** | [`governor.c#L57`](runtime/qnx/governor.c#L57) | `tg_governor_main` | Locks governor memory pages (`MCL_CURRENT \| MCL_FUTURE`) against paging jitter |
| **Process Supervisor & External `SIGKILL` Chaos (`posix_spawn`, `waitpid`, `kill`)** | [`supervisor.c#L32-L169`](runtime/qnx/supervisor.c#L32-L169) | `spawn_role`, `tg_supervisor_main`, `tg_hog_main` | Isolates every role in its own OS process, auto-restarts crashed roles (`100`–`500 ms`), and injects external `SIGKILL` / `SCHED_FIFO` CPU starvation |
| **Shared Memory & Lock-Free Atomic Ring (`shm_open`, `ftruncate`, `mmap`)** | [`tg_util.c#L115-L145`](runtime/qnx/tg_util.c#L115-L145), [`tg_events.h#L57-L166`](runtime/qnx/tg_events.h#L57-L166), [`recorder.c#L37-L127`](runtime/qnx/recorder.c#L37-L127) | `tg_shm_create`, `tg_shm_open_wait`, `tg_ring_publish`, `tg_ring_read`, `tg_chain_publish` | Exposes lock-free C11 release/acquire decision ring (`1024` slots) + seqlocked hash-chain head so recorder and gateway never contend with safety control |
| **Target Verification (`/proc/self/exefile`, `uname()`)** | [`main.c#L12-L29`](runtime/qnx/main.c#L12-L29), [`gateway.c#L86-L109`](runtime/qnx/gateway.c#L86-L109) | `self_path`, `send_hello` | Resolves binary path for `posix_spawn` and sends real target `uname()` in `hello` so UI hides/shows host-sim banner honestly |

---

## Honest Limitations

1. **Simulated Vehicle Kinematics & Lidar**: [`tg_core.c`](runtime/qnx/tg_core.c#L166-L183) models a 1D 20.0 m looped hospital corridor with idealized constant deceleration braking (`0.8 m/s²`), a synthetic pedestrian target, and synthetic ±1 cm lidar noise. Real physical tires, floors, multi-axis planning, and actuator dynamics are out of scope.
2. **Threat Boundary**: TICKGUARD defends against slow, stale, buggy, malicious, silent, or crashed AI planner processes and downstream telemetry/UI hangs. Compromised kernel/root permissions, physically spoofed sensor hardware signals, or an attacker modifying code inside the governor binary itself are outside the threat model.
3. **Host Build Environment Coverage**: All Node/TypeScript packages, 27 dashboard Vitest unit checks (including the 588-decision `tg_evaluate` audit and 200-record SHA-256 chain check), 17 bridge tests, and 4 Playwright Chromium specs were built and verified on this machine. Compiling `runtime/qnx` with `qcc -Vgcc_ntox86_64`, executing `make -C tests test`, and capturing live QNX QEMU metrics into [`docs/qnx-evidence/`](docs/qnx-evidence/README.md) must still be performed on a QNX SDP 8.0 Linux/WSL2 host.
4. **No Safety Certification**: Thresholds and test scripts are hackathon prototype artifacts only and do not represent compliance with ISO 26262, IEC 61508, IEC 62304, or IEC 62443.
5. **Chaos Build Flag**: Production deployments must compile with `-DTG_FAULT_INJECTION=0` so gateway and supervisor chaos commands (`ai_crash`, `governor_kill`, `cpu_hog`, `pedestrian`) are compiled out cleanly; the Chaos Lab route automatically hides itself when `hello.fault_injection === 0`.

---

## Hackathon & Documentation Links

- **Codelab Tutorial**: [`docs/codelab/index.md`](docs/codelab/index.md)
- **Devpost Submission Text**: [`docs/DEVPOST.md`](docs/DEVPOST.md)
- **Demo Video Script (2:50)**: [`docs/VIDEO_SCRIPT.md`](docs/VIDEO_SCRIPT.md)
- **Submission Checklist**: [`docs/SUBMISSION_CHECKLIST.md`](docs/SUBMISSION_CHECKLIST.md)
- **Wire Protocol Spec**: [`docs/PROTOCOL.md`](docs/PROTOCOL.md)
- **Architecture Deep-Dive**: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- **QNX Setup Guide**: [`docs/QNX_SETUP.md`](docs/QNX_SETUP.md)
- **License**: [MIT](LICENSE) · Third-party notices: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)
