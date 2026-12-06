# TICKGUARD — Devpost Submission Draft

- **Category**: Robotics & Medical
- **Target OS & Toolchain**: QNX SDP 8.0 (`QEMU x86_64` quick-start image, `qcc -Vgcc_ntox86_64`)
- **License**: MIT ([`LICENSE`](../LICENSE))
- **Repository URL**: `[FILL: public GitHub/GitLab/Bitbucket URL]`
- **Demo Video (< 3 min, YouTube Public)**: `[FILL: YouTube URL]`
- **Codelab Tutorial**: [`docs/codelab/index.md`](codelab/index.md)

> [!CAUTION]
> **Notice on Quantitative Claims (`docs/qnx-evidence/`)**: At the time this draft was authored on the Windows development workstation, [`docs/qnx-evidence/`](qnx-evidence/README.md) did not yet contain captured output from a live QNX SDP 8.0 / QEMU run. **Every placeholder marked `[FILL FROM docs/qnx-evidence/ ...]` MUST be populated from real QNX target captures (never host simulation) before submitting.**

---

## Inspiration

Autonomous robots operating around clinicians and patients in hospital corridors rely increasingly on AI motion planners. Those planners decide *what* path looks clear, yet typical middleware trusts them to deliver commands on time and act on fresh sensor frames. When an inference step stalls by 300 ms, reads a frozen camera/lidar frame, crashes, or ignores an obstacle, a drive controller following the last setpoint keeps moving into danger. We wanted to build an independent, real-time safety authority in QNX Neutrino where time, freshness, and isolation — not planner optimism — govern physical motion.

---

## What it does

**TICKGUARD** sits as a real-time safety firewall between an untrusted AI motion planner and the robot drive actuator:

1. **Temporal Command Leasing**: Every command sent by the AI planner carries only the sequence number of the lidar sample it claims to have used. The governor checks the timestamp of that sequence number in its own trusted history (`tg_gov_on_command` in [`runtime/qnx/tg_core.c`](../runtime/qnx/tg_core.c#L32-L72)); commands older than `150 ms` (`max_data_age_ms`) are rejected (`command_expired`), and approved commands receive an expiring `250 ms` movement lease.
2. **Independent Stopping Envelope**: Every 10 ms tick, the governor publishes a speed ceiling ($d_{\text{stop}} = v \cdot t_r + \frac{v^2}{2a} + d_{\text{margin}}$) computed strictly from fresh trusted sensor readings, independent of whatever the AI proposes ([`runtime/qnx/tg_policy.c`](../runtime/qnx/tg_policy.c#L36-L52)).
3. **Fail-Closed Operating Modes & Dead-Man Braking**: The system boots in `PROTECTIVE_STOP`, earning recovery one tier per second (`PROTECTIVE_STOP → RESTRICTED → CAUTION → NORMAL`) while escalating immediately on faults or close obstacles. If the AI stops sending, the `250 ms` lease drains to `0`; if the governor itself is killed (`SIGKILL`), the actuator's `150 ms` dead-man watchdog stops the robot independently until the supervisor respawns the governor in `PROTECTIVE_STOP`.
4. **Tamper-Evident Forensic Evidence & Command Center**: A separate low-priority recorder logs decisions and control events into `/tmp/tickguard_incidents.jsonl` sealed with a running SHA-256 hash chain, streamed live over TCP `:9000` through a TypeScript WebSocket relay to a dark Command Center featuring a real-time 3D corridor twin (React Three Fiber), Temporal Analytics charts, Chaos Lab self-verifying scenarios, Time-Travel Incident Replay with a causal `Why?` inspector, a zero-mismatch Policy Audit, and an in-browser WebCrypto log verifier + Tamper Demo.

---

## How we built it

### 1. Real-Time Safety Core on QNX SDP 8.0 (`runtime/qnx/`)

- **Process Isolation & Priorities ([`tg_ipc.h`](../runtime/qnx/tg_ipc.h#L47-L54), [`supervisor.c`](../runtime/qnx/supervisor.c#L32-L132))**: One multi-personality binary (`tickguard`, built with `qcc -Vgcc_ntox86_64`) spawns six separate QNX processes via `posix_spawn()` across a strict `SCHED_FIFO` priority ladder (`governor 60 > sensor 50 > actuator 45 > supervisor 40 > gateway 38 > recorder 36 > cpu_hog 35 > planner 20`).
- **Name Service & Synchronous Priority-Inheriting IPC ([`governor.c`](../runtime/qnx/governor.c#L51-L185), [`sensor.c`](../runtime/qnx/sensor.c#L9-L63), [`planner.c`](../runtime/qnx/planner.c#L9-L57))**: `governor` and `actuator` register via `name_attach()` (`/dev/name/local/tickguard.*`). Both `sensor` (`50 Hz`) and `planner` (`10 Hz`) send synchronous QNX messages (`MsgSend`); the governor times evaluations using `ClockCycles()` / `SYSPAGE_ENTRY(qtime)` ([`tg_util.c`](../runtime/qnx/tg_util.c#L20-L38)) and sends `MsgReply` *before* writing telemetry so bookkeeping never inflates control latency. Pages in the governor are pinned via `mlockall(MCL_CURRENT | MCL_FUTURE)` ([`governor.c#L57`](../runtime/qnx/governor.c#L57)).
- **Non-Blocking Pulses & Timer Ticks ([`tg_util.c`](../runtime/qnx/tg_util.c#L73-L106), [`actuator.c`](../runtime/qnx/actuator.c#L17-L69))**: `timer_create(CLOCK_MONOTONIC, ...)` with `SIGEV_PULSE_INIT` drives 10 ms and 20 ms loops without signal handlers. Governor-to-actuator control uses non-blocking `MsgSendPulse(coid, SIGEV_PULSE_PRIO_INHERIT, ...)` for `TG_PULSE_LEASE` and `TG_PULSE_CAP` so the highest-priority safety process can never block on downstream code.
- **Lock-Free Shared Memory Ring & Hash Chain ([`tg_events.h`](../runtime/qnx/tg_events.h#L57-L166), [`recorder.c`](../runtime/qnx/recorder.c#L20-L139))**: `tg_shm_create` maps `/tickguard_shm` (`shm_open` + `mmap`). A single-writer seqlock/atomic 1024-slot event ring feeds `recorder` and `gateway` without locks, while `recorder` seals every raw JSON line via `SHA-256(prev_hex + raw_payload)`.
- **Verified Target Measurements (`[FILL AFTER QNX RUN]`)**:
  - Target `uname()`: `[FILL FROM docs/qnx-evidence/uname.txt]`
  - Toolchain & ELF proof: `[FILL FROM docs/qnx-evidence/file.txt]`
  - Baseline vs `cpu_hog` governor decision latency (`p50`, `p95`, `p99`, `max`, sample count `N`): `[FILL FROM docs/qnx-evidence/ — never invent]`
  - Chaos Lab "Run all" target report (including `cpu_hog` pass verdict on QNX): `[FILL FROM docs/qnx-evidence/]`

### 2. Relay & Offline Command Center (`packages/protocol/`, `bridge/`, `dashboard/`)

- **Node.js Bridge (`bridge/`)**: Line-buffered NDJSON parser over TCP `:9000` (with 250 ms → 5 s jittered backoff, 2 s dead-link watchdog, and verbatim `raw` log reconstruction per `PROTOCOL.md §3`), WebSocket `/ws` fan-out (`ws`), strict command whitelist/rate limit firewall (`≤ 20 cmds/s`), and `/api/sessions` recording.
- **Dashboard (`dashboard/`)**: React 18, TypeScript (`strict: true`), Tailwind CSS, React Three Fiber + Drei 3D twin with automatic 2D SVG fallback, Canvas min-max decimated time-series charts (smooth over 30-min / 36k-sample histories), IndexedDB chunk persistence (`idb`), in-browser policy re-derivation (`588 decisions re-derived · 0 mismatches` against [`docs/sample_capture.ndjson`](sample_capture.ndjson)), and in-browser WebCrypto SHA-256 verification (`200 records` matching head `d30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd` in [`docs/sample_evidence_log.jsonl`](sample_evidence_log.jsonl)).

---

## Challenges we ran into

- **Avoiding Blocked Safety Paths While Keeping Telemetry Rich**: Early designs considered synchronous socket or file I/O from the governor. Separating `recorder` (priority 36) and `gateway` (priority 38) behind a C11 lock-free single-writer atomic ring (`seq_a`/`seq_b` in `tg_events.h`) and sending downstream commands strictly via `MsgSendPulse` guaranteed slow TCP clients or disk `fsync` calls never interrupt the governor (`priority 60`).
- **Zero-Mismatch Floating-Point Audit Across C and TypeScript**: Logged event fields (`obstacle_m` rounded to 1 cm, ages rounded to 0.1 ms in `tg_json.c`) can cause naive exact equality checks on derived stopping speeds to drift slightly. Aligning `tg_evaluate` rule ordering strictly between [`tg_policy.c`](../runtime/qnx/tg_policy.c#L54-L98) and [`policyAudit.ts`](../dashboard/src/utils/policyAudit.ts) achieved `0` mismatches across all `588` captured decisions.
- **Forensic UI Precision**: Scrubbing recorded decisions in Chromium revealed that animated counter tweens caused brief mid-interpolation values (e.g. `0.296` instead of `0.400 m/s`) during single-frame inspection, and Recharts sweep animations hid live streaming area series; adding an instant non-tweened readout mode for replay inspection and disabling chart animations on live series resolved both cleanly.

---

## Accomplishments that we're proud of

- **Zero-dependency C safety logic + 588-decision exact audit parity**: Pure-C governor math and TypeScript independent audit agree on all `588/588` decisions in the repository capture fixture.
- **Real external process faults (`SIGKILL` & `SCHED_FIFO` CPU hog)**: Chaos testing injects genuine process termination and priority contention from the supervisor (`supervisor.c`), never fake UI flags.
- **End-to-end cryptographic accountability**: Identical SHA-256 chain format verified in C (`tickguard verify`), Node ([`scripts/verify-log.mjs`](../scripts/verify-log.mjs)), and browser WebCrypto (`crypto.subtle`) across 200 fixture records, plus interactive tamper pinpointing.
- **100% offline-first dashboard**: Self-hosted fonts (`@fontsource`) and inline-CSS self-contained HTML reports pass Playwright zero-external-network assertions.

---

## What we learned

- **Treat time and data provenance as first-class control inputs**: A speed command cannot safely be judged without knowing the governor-verified age of the sensor sample it was planned on.
- **Separate critical and non-critical communication primitives by design**: QNX `MsgSend` works cleanly upstream where lower-priority callers wait for higher-priority safety replies, whereas `MsgSendPulse` + shared-memory rings prevent downstream slowness from ever back-pressuring safety loops.
- **Platform honesty avoids demo illusions**: Explicitly surfacing `uname()` in the top banner prevents accidental confusion between host development simulations and genuine QNX 8.0 target execution.

---

## What's next

- Bind sensor ingestion and actuator commands cleanly to physical ROS 2 / CAN lidar & motor drivers via QNX resource managers instead of the simulated 20 m corridor model.
- Capture and publish multi-hour hardware benchmarks on physical `aarch64le` hardware (`make ARCH=aarch64le`) alongside QEMU `x86_64` captures in [`docs/qnx-evidence/`](qnx-evidence/README.md).
- Sign recorded chain heads periodically with asymmetric keys or hardware TPM sealing for multi-device fleet forensics.

---

## Built with

- **Target OS & C Runtime**: QNX SDP 8.0 (`qcc -Vgcc_ntox86_64`), C11, Neutrino IPC (`name_attach`, `MsgSend`/`MsgReceive`/`MsgReply`, `MsgSendPulse`), POSIX shared memory & pulse timers, `SCHED_FIFO`, `ClockCycles()`, `mlockall`, `posix_spawn`.
- **Relay & Schema**: Node.js 20+, TypeScript (strict), `ws`, `tsx`, Vitest.
- **Command Center UI**: React 18, Vite, Tailwind CSS, Framer Motion, Three.js / `@react-three/fiber` / `@react-three/drei`, Zustand, Recharts, HTML5 Canvas, WebCrypto (`crypto.subtle`), IndexedDB (`idb`), `@fontsource`, React Testing Library, Playwright.

*Prototype notice: Demonstration evidence for a prototype. Thresholds are illustrative parameters, not validated safety limits, and no safety certification (ISO 26262 / IEC 62304) is claimed.*
