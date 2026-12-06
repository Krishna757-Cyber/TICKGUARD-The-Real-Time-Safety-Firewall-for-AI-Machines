# TICKGUARD architecture

## 1. Threat model — what are we protecting against?

The **AI planner is untrusted**. It can be slow, blind, wrong, malicious, silent or dead. The **sensor gateway and governor are the
trusted base**. Anything that reaches the actuator must have been approved by the governor within the last 250 ms.

| Failure | Defence | Where |
|---|---|---|
| AI answers late | Command judged on the age of the sensor snapshot it cites (> 150 ms ⇒ `command_expired`) | `tg_policy.c: tg_evaluate` |
| AI lies about its input's age | The governor looks the cited sample up in *its own* history by sequence number | `tg_core.c: tg_gov_on_command` |
| AI asks for a dangerous speed | Hard limit 1.5 m/s ⇒ reject; envelope ⇒ clamp | `tg_policy.c` |
| AI is blind (thinks path is clear) | Governor's ceiling is computed from *trusted* lidar, independent of the AI | `tg_core.c: tg_gov_on_tick` |
| AI silent / link lost | Lease expires after 250 ms; actuator brakes | `tg_core.c: tg_act_step` |
| AI crashes | Supervisor restarts it; lease already expired; mode degrades gracefully | `supervisor.c` |
| Governor crashes | Actuator dead-man: no ceiling update within 150 ms ⇒ brake; governor restarts fail-closed | `tg_act_step`, `supervisor.c` |
| Sensor freezes | Sample older than 120 ms ⇒ `PROTECTIVE_STOP` (ceiling 0) | `tg_required_mode`, `tg_gov_on_tick` |
| CPU starvation by a rogue process | Governor 60 > sensor 50 > actuator 45 > hog 35 > AI 20 (`SCHED_FIFO`) | `tg_ipc.h` |
| Dashboard hangs / floods | Gateway is a separate low-privilege process; ring is lock-free; slow clients are dropped | `gateway.c`, `tg_events.h` |
| Log tampering | SHA-256 hash chain; `verify` pinpoints the first altered line | `tg_json.c`, `recorder.c` |

Out of scope (be honest in the Devpost text): sensor spoofing, a compromised governor, hardware faults, real-world braking models,
certification evidence beyond the demo log.

## 2. Process map

```
                    trusted safety chain (never blocks on anything non-critical)
  ┌────────────┐ MsgSend (sample_ns, distance)      ┌──────────────────────┐ MsgSendPulse LEASE / CAP  ┌──────────────┐
  │ sensor  50 │ ─────────────────────────────────▶ │  GOVERNOR  prio 60   │ ────────────────────────▶ │ actuator  45 │
  │ 50 Hz      │ ◀── MsgReply (ack)                 │  tick 10 ms (timer   │   (non-blocking pulses)   │ physics 100Hz│
  └────────────┘                                    │  pulse), decisions   │                           │ lease + dead-│
  ┌────────────┐ MsgSend (cmd, basis seq)           │  = tg_core / policy  │                           │ man chain    │
  │ AI planner │ ─────────────────────────────────▶ │                      │                           └──────┬───────┘
  │ prio 20    │ ◀── MsgReply (verdict, granted)    └──────────┬───────────┘                                  │ shm (state)
  │ UNTRUSTED  │                                               │ lock-free event ring (single writer)         │
  └────────────┘                                               ▼                                              ▼
                                        ┌───────────────┐  ┌───────────────┐   non-critical, never waited for
  supervisor prio 40: spawn / restart ▶ │ recorder  36  │  │ gateway   38  │ ── TCP :9000 NDJSON ──▶ bridge ──▶ browser
  chaos: SIGKILL AI / governor, hog     │ hash chain    │  │ telemetry +   │
                                        └───────────────┘  │ fault inject  │
                                                           └───────────────┘
```

## 3. Timing definitions (what the numbers on the dashboard mean)

* **Decision latency** (`decision_us`): `ClockCycles()` at the moment the governor's `MsgReceive` returns, until just before `MsgReply`.
  It covers lookup of the cited sensor sample, policy evaluation, bookkeeping and the non-blocking `MsgSendPulse` to the actuator.
  It does **not** include scheduling latency before `MsgReceive` returned, the client's transit time, or event logging (done after the reply).
* **Ages** (`basis_age_ms`, `sensor_age_ms`) use `CLOCK_MONOTONIC` on the target and the timestamp the sensor gateway took *at sampling time*.
* Numbers measured in QEMU demonstrate *relative* behaviour (with/without faults), not real-hardware guarantees.

## 4. Why these design choices

1. **Governor is pure policy + thin IPC.** All decisions live in `tg_policy.c` / `tg_core.c` (no QNX includes), so the *same code* is
   exercised by 8 000+ host checks and by scenario tests; `governor.c` only moves bytes.
2. **Pulses downstream, messages upstream.** `MsgSend` blocks the sender until replied — fine for clients below the governor in
   priority, unacceptable towards the actuator. `MsgSendPulse` can never block.
3. **Boot fail-closed.** The governor starts in `PROTECTIVE_STOP` and earns `NORMAL` after ~3 s of fresh sensors and a clear path.
4. **Stop is always allowed.** A request for 0 m/s is honoured in every mode (fail-safe asymmetry).
5. **Rejections that are not the AI's fault** (stale sensor, obstacle, protective stop) do not count toward "AI misbehaving",
   so the mode machine does not blame the planner for a frozen lidar.
6. **Chaos from outside.** Crash and governor-kill faults are `SIGKILL`s from the supervisor: no test hooks inside the safety process.
7. **`-DTG_FAULT_INJECTION=0`** removes every chaos hook from the build (gateway commands and supervisor handling).

## 5. Parameters (illustrative, from `tg_policy.h`)

| | | | |
|---|---|---|---|
| max speed 1.5 m/s | max data age 150 ms | max sensor age 120 ms | reaction budget 0.10 s |
| brake 0.8 m/s² | margin 0.30 m | lease 250 ms | dead-man 150 ms |
| mode ceilings 1.5 / 1.0 / 0.4 / 0 m/s | near-stop 0.6 m | caution < 2.5 m | recovery 1 s per level |
