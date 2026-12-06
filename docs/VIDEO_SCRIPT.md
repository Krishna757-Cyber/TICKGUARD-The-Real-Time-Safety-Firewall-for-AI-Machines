# TICKGUARD Demo Video Script (2:50 Target · Strict < 3:00 Limit)

**Category**: Robotics & Medical · **Target**: QNX SDP 8.0 (`QEMU x86_64`, `qcc -Vgcc_ntox86_64`)

---

## Beat-by-Beat Storyboard

### 0:00 – 0:15 · Hook (The Latency & Trust Gap)

- **On screen**: Full-screen split view — left corner shows QNX QEMU serial/SSH terminal running `/tmp/tickguard`; right 80% shows Mission Control (`/mission`) with the 3D hospital corridor twin cruising smoothly in green `NORMAL` mode, cyan robot chasing the violet AI ghost ahead of it.
- **Narration**: *"Autonomous robots rely on AI planners that decide where to go—but cannot guarantee when an answer arrives or whether perception is still alive. TICKGUARD puts an independent QNX 8.0 safety firewall between the untrusted AI and the actuator, so AI proposes, and QNX decides."*
- **Commands / Clicks**: None yet (boot completed before recording so robot starts in `NORMAL` at ~1.2 m/s).
- **Fallback**: If boot hasn't cleared `PROTECTIVE_STOP`, hold 3 s before hitting record or start from `CAUTION → NORMAL` so viewers see smooth cruise cleanly.

---

### 0:15 – 0:30 · QNX 8.0 Target Proof

- **On screen**: Bring the QNX target SSH terminal to foreground (with QEMU window visible behind it). Run target inspection commands; briefly point mouse cursor at the top-bar platform badge in dashboard (`QNX 8.0.0 · x86pc`) showing **zero red host-simulation banner**.
- **Narration**: *"This is not a browser mock. We are running inside QNX SDP 8.0 on QEMU x86_64. `pidin` confirms isolated safety processes pinned to `SCHED_FIFO` priorities: the governor at 60, sensor at 50, actuator at 45, and the untrusted AI planner down at 20."*
- **Commands / Clicks**:
  ```sh
  uname -a
  pidin -p tickguard
  ls /dev/name/local
  ```
- **Fallback**: If terminal text is small, zoom terminal font to `16pt+` ahead of time; keep a pre-scrolled split pane showing `tickguard.governor` and `tickguard.actuator` in `/dev/name/local`.

---

### 0:30 – 1:00 · Mission Control: Blind AI + Pedestrian Scenario

- **On screen**: Dashboard `/mission` (left column Decision Card + right column Mode Ladder + center 3D Twin). Inject `ai_blind` and place a pedestrian `3.0 m` ahead of the robot. Keep camera on `Auto-Incident` preset as stopping-envelope ribbon shifts `NORMAL → CAUTION → PROTECTIVE_STOP` (turning crimson on breach), violet AI ghost keeps sailing at `1.2 m/s` through the pedestrian while cyan QNX clamps (`clamped_by_stopping_envelope`) and rejects (`obstacle_inside_stopping_envelope`), braking safely before the margin.
- **Narration**: *"Now we blind the AI planner and drop a pedestrian three metres ahead. Look at the violet ghost: the AI thinks the corridor is clear and keeps asking for full cruise speed. The QNX governor ignores the planner's view, reads trusted lidar timestamps directly, clamps the speed down inside the braking envelope, and stops short of our safety margin."*
- **Commands / Clicks**: From a host shell (or Chaos Lab quick controls):
  ```bash
  scripts/send.sh $TARGET_IP '{"cmd":"fault","name":"ai_blind","enable":true}'
  scripts/send.sh $TARGET_IP '{"cmd":"pedestrian","active":true,"ahead_m":3.0}'
  # After stop (~4 s):
  scripts/send.sh $TARGET_IP '{"cmd":"clear_faults"}'
  scripts/send.sh $TARGET_IP '{"cmd":"pedestrian","active":false}'
  ```
- **Fallback**: If timing needs tightening cleanly under 30 s, trigger via two queued clicks or pre-stage pedestrian command directly after showing steady cruise; keep `Mission` bottom Decision Ribbon visible to confirm `allow → clamp → reject`.

---

### 1:00 – 1:30 · Chaos Lab: Process Massacre (`ai_crash` + `governor_kill` Dead-Man) + CPU Storm

- **On screen**: Switch via shortcut `3` to **Chaos Lab** (`/chaos`). Click **Run** on **Process massacre** (confirm dialog -> **Confirm**), watching `AI Process Crash` and `Governor Kill` execute while the top statusbar increments `ai_restarts` / `gov_restarts` and flashes `PROTECTIVE_STOP` -> badge turns green **`PASS`**. Briefly scroll to **`CPU storm`** row running real `cpu_hog` (`hog_active=1`, `QNX` `PASS`: governor `p99 <= 3×` pre-fault).
- **Narration**: *"Next, Chaos Lab injects real OS faults from the supervisor. First `ai_crash` kills the planner with `SIGKILL`—its 250 millisecond lease simply expires. Then `governor_kill` kills the safety authority itself. Because the actuator enforces a 150 millisecond dead-man keepalive on non-blocking QNX pulses, it brakes immediately, and the respawned governor reboots fail-closed in protective stop."*
- **Commands / Clicks**:
  1. Press `3` (Chaos Lab).
  2. Click `Run` on **Process massacre** -> click Confirm button.
  3. (Optional quick highlight) Click `Run` on **CPU storm** if already captured in a fresh `Run all` report.
- **Fallback**: If `CPU storm` takes extra seconds on un-accelerated QEMU (no KVM), pre-run **`Run all (7 scenarios)`** right before starting the clip OR point at the live `Process massacre` `PASS` card + Analytics latency comparison plot.

---

### 1:30 – 2:00 · Time-Travel Replay + `Why?` + Zero-Mismatch Audit

- **On screen**: Click **`Inspect in Replay`** from the verified scenario row (or press `4` -> **Incident Replay** `/replay`). Point cursor to green banner **`N decisions re-derived · 0 mismatches`**. Scrub backwards/forwards smoothly across the incident (hover over or jump via `Next incident`) to show the **`REPLAY` watermarked 3D twin**, **`Why?` Decision Inspector** (`AI Asked`, `QNX Granted`, `Information Age`, failed rule check, `Lease revoked: YES`), and the **Causal Chain** (`Fault → Decision → Mode Escalation → Actuator Safe Stop`).
- **Narration**: *"For accountability, every telemetry sample stays queryable. Incident Replay independently re-derives every decision in the browser against `hello.policy`—zero mismatches. Clicking into the causal `Why?` inspector shows exactly what the AI asked, the sensor age measured by QNX, which rule failed, and how fast the robot stopped."*
- **Commands / Clicks**:
  1. Click `Inspect in Replay` link on scenario row (or press `4`).
  2. Click `Next incident` or drag timeline scrubber onto a `clamp` and a `reject` event.
- **Fallback**: If live session buffer is short, keep `sample_capture.ndjson` on disk ready to pick cleanly — **prefer live QNX session data recorded during the run**.

---

### 2:00 – 2:20 · Evidence Vault & Cryptographic Tamper Demo

- **On screen**: Press `5` (**Evidence Vault** `/evidence`). Click **`Fetch log (max 5000)`**. Watch WebCrypto `crypto.subtle` verify records to green **`INTACT`** matching the live target chain head. Under **Interactive Tamper Demo** (`LOCAL COPY ONLY — TARGET LOG UNTOUCHED`), click **`Flip a field`** -> red banner pinpoints exact broken line (`content_modified`) -> click **`Restore untouched copy`** -> click **`Delete a record`** -> red banner pinpoints exact broken prev link (`link_broken`).
- **Narration**: *"Finally, in Evidence Vault, the dashboard pulls the hash-chained JSONL log from the QNX recorder and verifies every SHA-256 link in the browser with WebCrypto. Editing a single speed digit or deleting one line on our local copy immediately pinpoints the exact tampered record and whether payload or link integrity broke."*
- **Commands / Clicks**:
  1. Press `5` -> click **`Fetch log (max 5000)`**.
  2. Wait for green **`INTACT`**.
  3. Click **`Flip a field`** -> point to broken line -> click **`Restore untouched copy`**.
  4. Click **`Delete a record`** -> point to `link_broken`.
- **Fallback**: Keep click sequence slow (~2 seconds per tamper edit) so YouTube compression leaves hash diagnostics legible at 1080p.

---

### 2:20 – 2:45 · Impact + Honest Disclosure (Real vs Simulated)

- **On screen**: Switch back to **Analytics** (`2`) or **QNX Proof** (`6`) showing real `uname` `QNX`, real latency histogram (`without fault` vs `with fault active`), and real Evidence Pack preview button.
- **Narration**: *"To be completely clear on what is real and what is simulated: QNX process isolation, `SCHED_FIFO` scheduling, pulse timers, `MsgSend` / `MsgSendPulse`, shared-memory rings, `SIGKILL` recovery, and SHA-256 log sealing all run natively on QNX SDP 8.0. What is simulated is the physical world—our robot drives around a virtual 20-metre hospital loop with idealized braking and lidar noise. All thresholds are prototype parameters, not certified safety limits."*
- **Commands / Clicks**: Press `6` (QNX Proof) or `2` (Temporal Analytics).
- **Fallback**: Read disclosure verbatim—judges explicitly reward clarity and engineering honesty.

---

### 2:45 – 2:50 · End Card

- **On screen**: Clean dark card (`#04060A` void background, cyan `#2DE2E6` & violet `#A78BFA` text — **no logos**):
  - `TICKGUARD — AI proposes. QNX decides.`
  - `QNX Global Hackathon · Category: Robotics & Medical`
  - `MIT Open-Source · Source & 45-min QNX Codelab in Repository`
  - `Prototype demonstration only — not a safety certification.`
- **Narration**: *"TICKGUARD: accountable, verifiable autonomy on QNX 8.0. Source code and hands-on codelab links are in the description."*

---

## Pre-Recording Verification Checklist

Verify every single item before uploading to YouTube:

- [ ] **Real QNX running**: Live QEMU QNX 8.0 window / terminal is clearly shown running `/tmp/tickguard` (`uname -a` displays `QNX`, `pidin -p tickguard` shows `SCHED_FIFO` priorities).
- [ ] **Red host-sim banner ABSENT**: Confirm the top-of-viewport red `NOT RUNNING ON QNX — HOST SIMULATION` banner is **not present** anywhere in the recording.
- [ ] **Platform badge reads `QNX`**: Top StatusBar platform pill displays `QNX 8.0.0 ...`.
- [ ] **Zero third-party trademarks or logos**: Verify no QNX, BlackBerry, hospital brand, or third-party logos appear in UI, slides, wallpaper, or terminal prompts.
- [ ] **Zero copyrighted music**: Spoken voiceover only (or clean silence between transitions) — no background music tracks.
- [ ] **Duration strictly under 3:00**: Final rendered MP4/WebM measures `<= 2:55` (target `2:50`).
- [ ] **Honest spoken disclaimer**: `2:20–2:45` beat states clearly out loud what runs natively on QNX vs what is simulated physics, and includes prototype non-certification disclaimer.
- [ ] **Video visibility**: Uploaded to YouTube as **Public** (not Private).
