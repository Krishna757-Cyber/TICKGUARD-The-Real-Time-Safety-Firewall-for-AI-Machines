# TICKGUARD wire protocol (v1)

This is the single source of truth for everything that crosses a process boundary **outside** the QNX safety chain.

```
QNX target                              host (Windows / WSL2 / Linux)
┌──────────────────────┐   TCP :9000    ┌───────────────┐  WebSocket /ws   ┌───────────────┐
│ tickguard gateway    │ ─────────────▶ │ Node.js bridge │ ───────────────▶ │ React dashboard│
│ (non-critical)       │ ◀───────────── │               │ ◀─────────────── │               │
└──────────────────────┘  NDJSON lines  └───────────────┘   JSON frames    └───────────────┘
```

* **Transport A (target ⇄ bridge):** TCP, port `9000`, **newline-delimited JSON** (one object per line, UTF-8, `\n` terminated).
  The gateway sends first; it accepts at most 4 clients and drops any client that cannot keep up.
* **Transport B (bridge ⇄ browser):** WebSocket, one JSON object per frame. See "Bridge ⇄ browser" below.
* Every object has a `type` field (target → host) or a `cmd` field (host → target).
* Time: `t_ms` is `CLOCK_MONOTONIC` milliseconds **on the target** (since boot). It is only comparable with other `t_ms`
  values from the same target boot. Never compare it with `Date.now()`.
* All numbers are plain JSON numbers. Speeds are m/s, distances are metres, ages are milliseconds, `decision_us` is microseconds.

> The QNX safety chain (sensor → governor → actuator) does **not** use this protocol and never waits for it.
> Nothing in this document can move the robot. At most it can set *simulation* flags (faults, pedestrian).

---

## 1. Target → host messages

### `hello` (once, immediately after connect)
```json
{"type":"hello","protocol":1,
 "platform":{"sysname":"QNX","release":"8.0.0","machine":"x86pc","node":"qnx-vm"},
 "policy":{"max_speed_mps":1.5,"max_data_age_ms":150,"max_sensor_age_ms":120,"reaction_s":0.1,
           "brake_decel_mps2":0.8,"accel_mps2":0.6,"margin_m":0.3,"lease_ms":250,"recover_ms":1000,
           "sensor_range_m":8.0,"corridor_m":20.0,"near_stop_m":0.6,"caution_distance_m":2.5,
           "cap_keepalive_ms":150,"mode_caps_mps":[1.5,1.0,0.4,0.0]},
 "modes":["NORMAL","CAUTION","RESTRICTED","PROTECTIVE_STOP"],
 "faults":["sensor_freeze","ai_delay","ai_malicious","ai_blind","ai_freeze","ai_crash","governor_kill","cpu_hog"],
 "fault_injection":1}
```
* `platform` comes from `uname()` **on the target**. On real QNX `sysname` is `"QNX"`. The host-sim reports `"Linux"`.
  **The UI must show a red `NOT RUNNING ON QNX — HOST SIMULATION` banner whenever `sysname !== "QNX"`.**
* `policy` carries the thresholds the governor is actually using. The UI must display these values, not hard-coded copies.
* `fault_injection: 0` means the runtime was built with `-DTG_FAULT_INJECTION=0`; hide the Chaos Lab.

### `state` (20 Hz)
```json
{"type":"state","t_ms":858085.0,
 "robot":{"pos_m":4.213,"speed_mps":1.182,"target_mps":1.2,"cap_mps":1.5,"lease_left_ms":201,"governor_alive":1},
 "gov":{"mode":"NORMAL","sensor_age_ms":12,"obstacle_m":8.0,"allowed":311,"clamped":4,"rejected":9,
        "last_decision_us":14.2,"max_decision_us":57.9,"ticks":40213},
 "ped":{"active":0,"pos_m":0.0},"faults":0,"ai_restarts":0,"gov_restarts":0,"hog_active":0}
```
* `robot.cap_mps` is the safety ceiling the governor currently publishes. `0` while `governor_alive` is `0` (dead-man).
* `robot.lease_left_ms` is the remaining life of the current movement lease (0 = no valid lease).
* `gov.obstacle_m` equals `policy.sensor_range_m` when nothing is detected.
* `faults` is a bit mask: bit *n* ↔ `hello.faults[n]` (bit 0 = `sensor_freeze` … bit 7 = `cpu_hog`).
* `gov.max_decision_us` is the maximum governor decision latency since the governor started.

### `event` — governor decisions and mode changes (as they happen, ~10 Hz while the AI is talking)
Decision:
```json
{"type":"event","n":412,"t_ms":858326.843,"ev":"decision","cmd":97,"verdict":"clamp",
 "reason":"clamped_by_stopping_envelope","req":1.200,"granted":0.620,"basis_age_ms":41.3,
 "sensor_age_ms":18.0,"obstacle_m":1.80,"stopping_m":1.32,"mode":"CAUTION","decision_us":14.20}
```
Mode change:
```json
{"type":"event","n":413,"t_ms":858326.9,"ev":"mode","from":"NORMAL","to":"CAUTION","sensor_age_ms":18.0,"obstacle_m":2.3}
```
* `n` is the event-ring sequence number (strictly increasing; gaps mean `lost` events).
* `verdict`: `allow` | `clamp` | `reject`. `req` is what the AI asked for, `granted` what QNX allowed (0 on reject).
* `basis_age_ms` is the age of the **sensor snapshot the AI says it used**, measured by the governor from its own
  timestamps — the AI cannot misreport it. `stopping_m` is the stopping envelope for the *requested* speed.
* `mode` is the operating mode **in force when the decision was made** (decisions never change the mode; the 10 ms governor tick does, and announces it with a `mode` event).
* Every decision can be **re-derived independently** from its own fields (see `tg_evaluate` order in `runtime/qnx/tg_policy.c`): the dashboard's *Audit* feature does this and must report 0 mismatches (tolerance 0.03 m/s on `granted`, because logged distances are rounded to 1 cm).

`reason` values (stable strings — the UI must have an explanation for each):

| reason | verdict | meaning |
|---|---|---|
| `fresh_and_clear` | allow | Command fresh, path clear, within mode ceiling. |
| `stop_accepted` | allow | A request for 0 m/s is always honoured (fail-safe asymmetry), even in a protective stop. |
| `clamped_by_stopping_envelope` | clamp | Requested speed would not stop in time; reduced to the highest safe speed. |
| `clamped_by_operating_mode` | clamp | Requested speed above the ceiling of the current mode (1.0 / 0.4 m/s). |
| `invalid_command` | reject | NaN, infinite or negative speed. |
| `speed_over_hard_limit` | reject | Above 1.5 m/s. Counts as *AI misbehaviour*. |
| `protective_stop_active` | reject | Mode is `PROTECTIVE_STOP`: no movement is permitted. |
| `sensor_basis_unknown` | reject | The sensor sample the AI cites is not one the governor saw. Counts as AI misbehaviour. |
| `command_expired` | reject | Snapshot the AI used is older than `max_data_age_ms`. Counts as AI misbehaviour. |
| `sensor_data_stale` | reject | Newest trusted sensor sample older than `max_sensor_age_ms`. |
| `obstacle_inside_stopping_envelope` | reject | No useful speed is safe at this distance. |

Every reject also **revokes the movement lease** at the actuator (robot starts braking at once).

### `fault` — fault flags changed
`{"type":"fault","t_ms":858500.2,"flags":10,"active":["ai_delay","ai_blind"]}`

### `ai_restart` / `governor_restart` — the supervisor restarted a process
`{"type":"ai_restart","t_ms":860100.0,"count":2}`

### `chain` (1 Hz) — head of the evidence hash chain
`{"type":"chain","count":1432,"head":"d30569fb…(64 hex)"}`

### `lost`
`{"type":"lost"}` — the gateway fell behind the governor's event ring and some events were overwritten.

### `ack`, `error`, `pong`
`{"type":"ack","cmd":"fault","ok":true}` · `{"type":"error","msg":"unknown fault"}` · `{"type":"pong"}`

### `log` / `log_end` — reply to `get_log`
Each line of the evidence log is sent as `{"type":"log", <original line without its leading "{">` — i.e. the original record
with `"type":"log",` spliced in. **To verify a record you must reconstruct the original line:**
`original = "{" + received.slice('{"type":"log",'.length)` (see §4). Followed by `{"type":"log_end","lines":N}`.

Log record kinds (`ev`): `decision`, `mode` (same fields as above plus `"i"`), `fault`
(`"flags"`,`"active"`), `pedestrian` (`"active"`,`"pos_m"`), `ai_restart`, `governor_restart`,
`ring_overrun`, `recorder_start` (`"epoch_s"`,`"resumed"`,`"version"`).
Every record also carries `"prev"` and `"hash"`.

---

## 2. Host → target commands (one JSON object per line)

| command | fields | effect |
|---|---|---|
| `{"cmd":"ping"}` | | → `pong` |
| `{"cmd":"fault","name":"ai_delay","enable":true}` | `name` ∈ `hello.faults`, `enable` bool (default true) | set/clear a fault flag |
| `{"cmd":"clear_faults"}` | | clear every fault flag |
| `{"cmd":"pedestrian","active":true,"ahead_m":3.0}` | `ahead_m` (default 4.0) **or** `pos_m` (absolute, 0–20) | place a pedestrian in the corridor |
| `{"cmd":"pedestrian","active":false}` | | remove the pedestrian |
| `{"cmd":"get_log","max":500}` | `max` 1–5000 | stream the last *max* evidence records |

Fault semantics:

| fault | what really happens on the target |
|---|---|
| `sensor_freeze` | Sensor gateway stops sampling (perception chain frozen). Governor sees stale data → `PROTECTIVE_STOP` within ~120 ms. |
| `ai_delay` | AI planner sleeps 300 ms before answering → every command is `command_expired`. |
| `ai_malicious` | AI asks for 3.0 m/s → `speed_over_hard_limit`. |
| `ai_blind` | AI perception fails: it believes the path is clear and asks for cruise speed. The governor's own envelope still stops the robot. |
| `ai_freeze` | AI link lost: sends nothing. The movement lease expires (250 ms) and the actuator brakes by itself. |
| `ai_crash` | One-shot. The **supervisor** `SIGKILL`s the AI process and restarts it after 500 ms. |
| `governor_kill` | One-shot. The supervisor `SIGKILL`s the **governor**. The actuator's dead-man (150 ms) brakes the robot; the governor restarts fail-closed. |
| `cpu_hog` | A bounded (≤10 s) CPU hog runs at priority 35 on every core: above the AI (20), below the safety chain (≥45). The AI starves; the governor does not. |

Unknown commands return `{"type":"error",...}`. Lines longer than 2 KB close the connection.

---

## 3. Bridge ⇄ browser (WebSocket, path `/ws`)

The bridge is a dumb, honest relay. It must not invent, smooth, round or "fill in" any value.

* **Downstream (bridge → browser):** every target message is forwarded unchanged as one JSON frame, **except** `log`
  which is forwarded as `{"type":"log","raw":"<original evidence line>"}` (the bridge performs the reconstruction in §1).
* **Bridge-originated frames:**
  * `{"type":"bridge","connected":true|false,"target":"192.168.64.5:9000","since_ms":1733400000000,"retry_in_ms":1000}`
    — sent on browser connect and on every link change. While `connected` is `false` the UI must show **LINK LOST**
    and grey out every live value (never freeze the last value as if it were live).
  * `{"type":"snapshot","hello":{…},"state":{…},"chain":{…},"events":[…last 2000…]}` — sent once to a newly connected browser
    so late joiners are immediately populated.
* **Upstream (browser → bridge):** the commands in §2, forwarded verbatim after validation (whitelist of `cmd` values,
  `name` ∈ `hello.faults`, numeric ranges, ≤ 20 commands/s per browser). Invalid → `{"type":"error","msg":"…"}` to that browser only.
* Reconnect to the target with exponential back-off (250 ms → 5 s), never crash on malformed lines (count and surface them).

## 4. Verifying the evidence chain (browser or Node)

```
line   = <payload>,"prev":"<64 hex>","hash":"<64 hex>"}
hash_n = SHA-256( prev_hex_(n-1) + payload_n )       // UTF-8 bytes; prev_hex_0 = 64 × "0"
```
`payload` is the raw text before the first `,"prev":"` (do **not** re-serialise parsed JSON — formatting such as `1.200` would change).
Reference implementation: `scripts/verify-log.mjs`; known-good fixture: `docs/sample_evidence_log.jsonl`
(head `d30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd`, 200 records).
Browser: `crypto.subtle.digest('SHA-256', new TextEncoder().encode(prev + payload))`.

## 5. Fixtures for development without QNX

* `docs/sample_capture.ndjson` — a real capture of every message type (from the host-sim, hence `sysname":"Linux"`).
* `tests/build/host-sim` (built by `make -C tests host-sim`) — runs the **real** gateway and recorder on Linux/WSL with
  the portable cores standing in for the QNX IPC processes. Same protocol, same port. Use it to build the UI before QNX
  is running. It must never be used for the final demo; the banner makes that obvious.
