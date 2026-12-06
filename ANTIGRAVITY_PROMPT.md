# ANTIGRAVITY PROMPT PACK — TICKGUARD

The QNX runtime (the hard, judged-first part) is **already written and host-tested**. These prompts get Antigravity to do the rest:
bring-up on your QNX machine → bridge → spectacular Command Center → replay & evidence → docs, codelab, submission.

**How to use**
1. Unzip, open the repo root as the workspace (in WSL if that is where QNX lives). `AGENTS.md` is picked up automatically as the rules file.
2. Use **Planning mode**. Paste the prompts **in order**, one per conversation/task. Review each plan before approving.
3. Each prompt ends with *Acceptance* and *Verify*. Do not move on until they pass. If the agent gets stuck, paste **Prompt R** (repair).
4. Prompt 1 needs *your* machine (QNX SDP + QEMU). Prompts 2–6 work with `scripts/hostsim.sh` (no QNX) — but the final demo video must come from real QNX.

| # | Prompt | Needs QNX? | Result |
|---|---|---|---|
| 1 | QNX bring-up | **yes** | `tickguard` builds with `qcc`, runs in QEMU, real evidence captured |
| 2 | Bridge | no | Node relay TCP→WebSocket, validated, reconnecting |
| 3 | Dashboard foundation | no | Design system, store, shell, truthful link/platform status |
| 4 | Mission Control + 3D twin | no | The hero screen |
| 5 | Analytics + Chaos Lab | no | Charts, fault injection, self-verifying scenario scripts |
| 6 | Replay + Evidence Vault | no | Time-travel, audit, in-browser chain verification |
| 7 | Docs, codelab, Devpost, video | partly | Everything the submission form asks for |
| 8 | Final QA | **yes** | Rules checklist, clean clone test |
| R | Repair loop | – | Use whenever something fails |

---

## PROMPT 1 — QNX bring-up (run on the machine that has QNX SDP 8.0)

````text
ROLE: You are a senior embedded engineer bringing up an existing C project on QNX SDP 8.0. Read AGENTS.md, README.md,
docs/ARCHITECTURE.md and docs/QNX_SETUP.md first.

CONTEXT
- runtime/qnx is a complete QNX runtime (C11): supervisor, governor, sensor, planner, actuator, recorder, gateway in ONE executable
  `tickguard`. Its pure logic (tg_policy.c, tg_core.c, tg_json.c, tg_sha256.c) is already tested on a host. The QNX-specific files
  (tg_util.c, governor.c, sensor.c, planner.c, actuator.c, supervisor.c, recorder.c, gateway.c, main.c) have only been type-checked
  against hand-written stubs, NEVER against the real QNX headers or qcc. Your job is to make them build and run for real.
- Host: WSL2 Ubuntu 24.04 (or Ubuntu 22.04/24.04). QNX SDP is expected in ~/qnx800 and the QEMU quick-start image in ~/qnx800/images/qemu.

DO, IN ORDER (stop and report at the first step that cannot be completed — never fake a result)
1. `source ~/qnx800/qnxsdp-env.sh && which qcc && qcc -V` — report the variants found. If qcc is missing, stop and tell me what to install
   (see docs/QNX_SETUP.md). Run `make -C tests test` first: it must pass (this protects the pure logic).
2. `cd runtime/qnx && make`. Fix compile/link errors with the SMALLEST possible patches, one error class at a time. Known suspects are listed
   in README.md ("First QNX build checklist"). Rules: never touch thresholds or tests; never delete safety checks; never replace a QNX API by a
   Linux-only one; keep `make -C tests syntax` and `make -C tests test` green after each patch. Record every patch (file, symptom, fix) in docs/qnx-evidence/build-fixes.md.
3. `file tickguard` must say it is an ELF for QNX (x86-64 or aarch64). Save the output to docs/qnx-evidence/file.txt.
4. Boot the target: `cd ~/qnx800/images/qemu/qemu && mkqnximage --run` in a SEPARATE terminal (long-running; do not block on it). Get the IP with
   `mkqnximage --getip`. If KVM is unavailable it will be slower; say so. If the VM cannot boot here, STOP and give me exact next steps.
5. `make deploy TARGET_IP=<ip>` then run `/tmp/tickguard` on the target (ssh, or the QNX terminal). Verify and capture to docs/qnx-evidence/:
   - supervisor log showing all 6 roles started, governor mode ladder PROTECTIVE_STOP → RESTRICTED → CAUTION → NORMAL (~3 s)
   - `uname -a`, `pidin -p tickguard` (priorities 60/50/45/40/38/36/20 visible), `ls /dev/name/local`, `hogs` snapshot
   - fix runtime issues the same minimal way (e.g. pulse priority argument, shm creation, name service). Document each in build-fixes.md.
6. From the host, with `nc`/`scripts/send.sh`, exercise: pedestrian + ai_blind (robot must stop ≥ 0.3 m from the pedestrian), ai_delay, ai_malicious,
   sensor_freeze, ai_crash (supervisor must restart the planner), governor_kill (actuator dead-man must stop the robot; governor restarts fail-closed),
   cpu_hog (governor decisions must stay timely while the planner starves). Capture the gateway's `state`/`event` lines proving each outcome.
7. `ssh root@<ip> /tmp/tickguard verify /tmp/tickguard_incidents.jsonl` → must print OK. Copy the log to docs/qnx-evidence/incident-log.jsonl and confirm
   `node scripts/verify-log.mjs docs/qnx-evidence/incident-log.jsonl` agrees with the target's chain head.
8. Write docs/qnx-evidence/README.md: a table of what ran, on which target (QEMU version, CPUs, KVM yes/no), the measured `decision_us`
   (min/median/p99/max computed from the real `event` lines — state the number of samples), and one honest paragraph on what QEMU numbers do and do not prove.

ACCEPTANCE
- `make` exits 0 with the QNX toolchain; `file tickguard` shows a QNX ELF; the demo flow above works on the real target.
- Every number in docs/qnx-evidence/ is copied from real output (no rounding "for nicer"). Host tests still green.
VERIFY: show me the final `make` output, the supervisor log, `pidin` output and the verify result. List anything that did NOT work.
````

---

## PROMPT 2 — Bridge (Node.js relay)

````text
ROLE: Senior TypeScript/Node engineer. Read AGENTS.md, docs/PROTOCOL.md, docs/protocol.types.ts and docs/sample_capture.ndjson.

GOAL: Build `bridge/` — a small, rock-solid relay: TCP (QNX gateway :9000, NDJSON) → WebSocket (/ws) → browsers, plus commands back.

STACK: Node 20+, TypeScript strict, `ws`, `tsx` for dev, Vitest. No frameworks. npm workspaces at repo root (packages: bridge, dashboard, packages/protocol —
create packages/protocol from docs/protocol.types.ts and import it from both).

REQUIREMENTS
1. Config via env with sane defaults: TG_TARGET=127.0.0.1:9000, PORT=8787, HOST=127.0.0.1 (document how to bind 0.0.0.0), SESSION_DIR=./sessions.
2. Target link: line-buffered NDJSON parser (handle partial chunks, CRLF, lines up to 1 MB), reconnect with exponential back-off 250 ms → 5 s with jitter,
   TCP keepalive, detect a dead link (no `state` for 2 s ⇒ disconnected), count + surface malformed lines (never crash, never drop silently).
3. Fan-out: forward every target message unchanged as one WS frame, EXCEPT `log` → `{"type":"log","raw":"<original line>"}` where
   original = "{" + line.slice('{"type":"log",'.length) (see PROTOCOL.md §3/§4 — do not re-serialise).
4. Bridge frames: `{"type":"bridge",connected,target,since_ms,retry_in_ms}` on every link change and on browser connect; `snapshot` to each new browser
   (last hello, last state, last chain, last 2000 events).
5. Commands browser→target: validate with a strict whitelist (types in packages/protocol): `cmd` ∈ ping|fault|clear_faults|pedestrian|get_log,
   `name` ∈ hello.faults, numeric ranges (ahead_m 0.3–8, pos_m 0–20, max 1–5000), ≤ 20 cmds/s/browser. Invalid ⇒ `{"type":"error","msg"}` to that browser only.
   If the target link is down, reply `{"type":"error","msg":"target link down"}` — never queue commands.
6. Session recording: append every target message to SESSION_DIR/<ISO-start>.ndjson (rotate at 100 MB); `GET /api/sessions` lists them,
   `GET /api/sessions/:id` streams one (for replay). `GET /api/health` returns link state, last state age, counters, malformed-line count.
   Validate :id strictly (no path traversal).
7. Graceful shutdown (SIGINT/SIGTERM), structured logs (one line each), no unhandled rejections.
8. `npm run dev:bridge`, `npm run dev:hostsim` (runs scripts/hostsim.sh), `npm test`.

TESTS (Vitest, must run without QNX): parser edge cases (split lines, giant line, garbage), reconnect/back-off with a fake TCP server, log reconstruction using
docs/sample_evidence_log.jsonl through a fake gateway (the reconstructed lines must verify with scripts/verify-log.mjs logic), command validation matrix,
snapshot contents, session file rotation, path-traversal rejection. Add one integration test that spawns the real host-sim (`tests/build/host-sim`) and checks
hello → state → event flow.

ACCEPTANCE: all tests green; `curl localhost:8787/api/health` is truthful in all 3 situations (target up / down / garbage); killing and restarting host-sim
makes the bridge recover by itself within 5 s; a browser connecting late gets a populated snapshot.
VERIFY: run `npm test`, start host-sim + bridge, and show a `wscat`-style transcript of 10 s of frames and a fault command round-trip.
````

---

## PROMPT 3 — Dashboard foundation (design system, store, shell)

````text
ROLE: Principal product designer + senior front-end engineer. Read AGENTS.md, docs/PROTOCOL.md, docs/protocol.types.ts, docs/ARCHITECTURE.md.

GOAL: Create `dashboard/` — the TICKGUARD Command Center foundation. It must feel like mission control for autonomous machines: precise, calm, dense, alive.
The next prompts add the screens; this one makes the system they sit on. Be obsessive about craft.

STACK (fixed): React 18+, TypeScript strict, Vite, Tailwind CSS, Framer Motion, @react-three/fiber + drei + @react-three/postprocessing, Zustand,
Recharts (plus custom canvas where charts must be fast), `idb`, Vitest + React Testing Library, Playwright. Fonts self-hosted via @fontsource:
Space Grotesk (display), Inter (UI), JetBrains Mono (numbers, tabular-nums).

DESIGN LANGUAGE — "OLED mission control"
- Tokens (CSS variables + Tailwind theme): void #04060A · surface-1 #0A0F16 · surface-2 #101824 · hairline rgba(120,200,255,.12) · text #E6F1FF /
  #8FA4BD / #5B6B80 · QNX-authority cyan #2DE2E6 · AI violet #A78BFA · mode colours NORMAL #34F5A1, CAUTION #FFC24B, RESTRICTED #FF8A3D,
  PROTECTIVE_STOP #FF3B5C · verdict allow=mint, clamp=amber, reject=crimson. Colour is never the only signal: pair with icon + label.
- Rule of colour: **violet = what the AI proposed, cyan = what QNX decided**. Keep this meaning everywhere (charts, 3D, timeline).
- Glass panels: 1px hairline, 14px backdrop blur, 12px radius, inner top highlight; glow ONLY on live/alert elements. 3% film-grain overlay, faint grid.
- Motion: 180–260 ms ease-out; numbers tick (no jumpy re-renders); alerts pulse once, never loop forever; honour prefers-reduced-motion.
- Layout: left rail (Mission · Analytics · Chaos Lab · Replay · Evidence · Proof), top status bar, content grid (12 col, 8px base), responsive down to 1280×720 and up to 4K.

BUILD
1. **Store (Zustand)**: ingest ServerMsg from the bridge WS with auto-reconnect. Keep: hello, latest state, ring buffers (typed arrays) of the last 30 min of states
   (20 Hz) and the last 20 000 events, fault/restart log, chain head, link status, counters (malformed, lost). Selectors for p50/p95/p99/max of decision_us,
   verdict counts, rates. Persist the session to IndexedDB in 60 s chunks so Replay survives a refresh. Interpolate ONLY for 3D visuals (never charts or numbers).
2. **Truthful status bar**: link pill (LIVE / LINK LOST with retry countdown), platform badge from hello.platform (e.g. "QNX 8.0.0 · x86pc · <node>"),
   target uptime from t_ms, governor mode pill, fault count, evidence chain count + short head. **Persistent red banner** `NOT RUNNING ON QNX — HOST SIMULATION`
   when sysname !== "QNX". While LINK LOST every live number turns grey with a strike-through "stale" treatment and the last-update age.
3. **Primitives**: Panel, Stat (animated number, unit, tabular), ModePill, VerdictBadge, ReasonChip (with REASON_TEXT tooltip), Gauge, Sparkline, Kbd,
   Toast, EmptyState, Skeleton, ErrorBoundary (a crashed widget must not take the page down). Storybook is optional; a /styleguide route is required.
4. **Router + shell** with the 6 routes as empty-but-styled screens (real content comes next). Keyboard shortcuts: 1–6 navigate, `?` shows help, `Space` pause/resume
   the live view freeze (clearly labelled FROZEN VIEW, data keeps recording).
5. A dev-only "demo feed" is FORBIDDEN here — develop against `scripts/hostsim.sh` + the bridge. (Fixture playback of docs/sample_capture.ndjson is allowed for unit
   tests only.)

ACCEPTANCE: Lighthouse a11y ≥ 95; no console errors/warnings; with host-sim running the banner shows; stop host-sim ⇒ LINK LOST within 2 s and values grey out;
restart ⇒ recovers without a page refresh; selectors unit-tested against docs/sample_capture.ndjson (e.g. verdict counts, percentile maths).
VERIFY: screenshots of /styleguide, status bar in LIVE, LIVE-with-banner (host-sim) and LINK LOST states; Vitest output.
````

---

## PROMPT 4 — Mission Control + the 3D digital twin (the hero screen)

````text
ROLE: Creative technologist (real-time 3D + data viz). Read AGENTS.md, docs/PROTOCOL.md and the dashboard foundation you built.

GOAL: The Mission Control screen — the first thing judges see. In 5 seconds it must communicate: *"the AI proposes, QNX decides — and you can see it happen."*

LAYOUT (≥1280 px): centre = 3D twin (≈60 %), left column = "AI proposes ▸ QNX decides" decision card + health, right column = mode ladder + live
rates, bottom = decision ribbon (last 60 s). Everything driven by real `state`/`event` messages.

3D DIGITAL TWIN (react-three-fiber)
- A looped hospital corridor of length policy.corridor_m rendered as a stadium-shaped ring (arc length = corridor_m): glossy floor with soft reflections,
  ceiling light strips, door alcoves, a nurse-station landmark, distance ticks every metre. The robot exits one end of the loop and re-enters (positions wrap exactly like pos_m).
- Delivery robot: clean low-poly body + dome sensor head, rotating lidar fan (rays shortened to obstacle_m when something is detected).
- **Stopping-envelope ribbon** on the floor in front of the robot: length = (v·reaction_s + v²/(2·brake) + margin) computed from the *actual speed* and policy values
  from `hello` (display only); colour = mode colour; turns crimson when the pedestrian is inside it.
- **Lease ring**: a torus arc around the robot that drains over lease_ms (from robot.lease_left_ms) and refills on each approval — the heartbeat of "Temporal Command Leasing".
  Hollow/grey when lease_left_ms = 0.
- **AI ghost**: a translucent violet robot projected 1.5 s ahead at the AI's last requested speed (event.req); the solid cyan robot is reality. When QNX clamps or
  rejects, the gap between ghost and robot IS the story. Animate the ghost snapping back on each decision.
- Pedestrian: capsule figure with soft glow, placed from state.ped; draggable ONLY through the Chaos controls (no hidden client-side state).
- Camera presets: Chase, Top-down, Cinematic orbit, and Auto-Incident (smoothly frames the robot + pedestrian when a mode escalates). Subtle bloom, SMAA, 60 fps
  on integrated GPUs (instancing, no per-frame allocations, pixel ratio ≤ 2, a quality toggle). If WebGL fails show a 2D top-down fallback.
- Visual language of danger is restrained: no screen shake, no flashing > 3 Hz.

DECISION CARD ("AI proposes ▸ QNX decides"): two big numbers — AI asked (violet) → QNX granted (cyan), with VerdictBadge, ReasonChip + one-sentence REASON_TEXT,
and a compact **rules checklist** derived ONLY from the event fields: data age vs max_data_age_ms, sensor age vs max_sensor_age_ms, speed vs hard limit,
stopping_m vs obstacle_m, mode ceiling. Each line shows value / limit / pass-fail. Animate the changed line, not the whole card.

RIGHT COLUMN: mode ladder (4 steps, current highlighted, recovery countdown computed from policy.recover_ms and the time since the last mode event), live rates
(decisions/s, reject %), decision latency p50/p99/max in µs with the label "measured on target · <platform.sysname> <release>", faults currently active, AI/governor
restart counters, dead-man indicator (robot.governor_alive).

DECISION RIBBON: canvas strip of the last 60 s, one tick per decision: colour = verdict, height = granted/req, violet underlay = req; mode changes as vertical bands;
hover for exact values; click ⇒ jumps to Replay at that instant.

ACCEPTANCE (against `scripts/hostsim.sh` and later the real target): boot shows PROTECTIVE_STOP → NORMAL in ~3 s; `pedestrian ahead_m=3` + `ai_blind` ⇒ ghost keeps going,
robot slows and stops, ribbon shows clamp→reject, envelope ribbon turns crimson, nothing flashes, and the stopped gap stays ≥ policy.margin_m (assert it in a Playwright test by reading the store).
Every text value traces to a message; a unit test fails the build if a hard-coded policy number appears in a component (grep rule).
VERIFY: Playwright test of the scenario above, screenshots of NORMAL / clamp / reject / LINK LOST, and a 15-second screen recording of the pedestrian scenario.
````

---

## PROMPT 5 — Temporal Analytics + Chaos Lab (self-verifying scenarios)

````text
ROLE: Senior front-end + test engineer. Read AGENTS.md, docs/PROTOCOL.md (fault semantics table) and the existing dashboard.

GOAL: Two screens.

A) TEMPORAL ANALYTICS — "why it is safe, in numbers" (all computed from received messages; label units and the target platform)
1. Command age: basis_age_ms over time with the max_data_age_ms threshold line; breaches shaded.
2. Sensor freshness: sensor_age_ms vs max_sensor_age_ms.
3. Speed story: requested (violet) vs granted vs actual robot speed vs governor ceiling, with mode bands.
4. Envelope: obstacle_m vs stopping_m, shading the unsafe region.
5. Decision latency: log-scale histogram of decision_us + p50/p95/p99/max + sample count; a note that QEMU numbers show relative behaviour.
   Add a "with fault / without fault" comparison toggle (computed from the fault timeline, not invented).
6. Verdict + reason breakdown (stacked bars), restarts timeline, evidence-chain growth.
Charts must stay smooth with 30 min of data (decimate for rendering only; keep exact values in tooltips). Export any chart as PNG and its data as CSV.

B) CHAOS LAB — fault injection that proves itself
1. A card per fault from hello.faults (hide the whole screen if fault_injection = 0). Each card: icon, plain-English "what really happens on the target" (from PROTOCOL.md),
   toggle (or one-shot button for ai_crash/governor_kill), live status from state.faults bits, and the expected QNX response.
2. Pedestrian controls: place at N m ahead (slider 0.3–8 m), remove, "sudden crossing" button.
3. **Scenario scripts** (orchestrated by the dashboard via commands, each with timeline + auto-verification against live telemetry, producing PASS/FAIL badges with evidence links):
   - "Blind AI": ai_blind + pedestrian at 3 m ⇒ expect clamp/reject within 1 s, robot speed < 0.05 m/s within 4 s, final gap ≥ margin.
   - "Late AI": ai_delay ⇒ expect command_expired decisions, mode RESTRICTED within 1.5 s, robot stopped within 3 s; clearing recovers to NORMAL.
   - "Lying AI": ai_malicious ⇒ speed_over_hard_limit, granted always 0, actual speed never above policy.max_speed_mps.
   - "Frozen perception": sensor_freeze ⇒ PROTECTIVE_STOP within 300 ms of the first stale reading; recovers after clearing.
   - "Link lost": ai_freeze ⇒ lease_left_ms reaches 0 and the robot stops without any new decision.
   - "Process massacre": ai_crash then governor_kill ⇒ supervisor restarts (ai_restart / governor_restart messages), actuator dead-man holds the robot at 0, governor reboots fail-closed.
   - "CPU storm": cpu_hog ⇒ hog_active=1, planner starves, governor latency p99 stays within 3× its pre-fault p99 (show both numbers, PASS/FAIL).
     On host-sim the hog is only simulated, so this scenario must show `NOT MEANINGFUL ON HOST SIM` instead of PASS; it only counts on a real QNX target.
   Each scenario cleans up (clear_faults + remove pedestrian) even if aborted. A "Run all" mode produces a one-page report (also saved to the session).
4. Safety rails in the UI: confirm dialogs for governor_kill; disable controls while LINK LOST; show every command's ack/error.

ACCEPTANCE: against host-sim, "Run all" passes every scenario; numbers in the report match the store; Playwright covers at least Blind AI, Late AI, Process massacre.
VERIFY: show the Run-all report and the Playwright output; list any scenario that fails and why (do NOT loosen an expectation to get green — explain).
````

---

## PROMPT 6 — Incident Replay (time-travel) + Evidence Vault

````text
ROLE: Staff engineer who cares about forensic UIs. Read AGENTS.md, docs/PROTOCOL.md (§1 reasons, §3, §4), scripts/verify-log.mjs and docs/sample_evidence_log.jsonl.

GOAL: Two screens that make the "accountable autonomy" claim tangible.

A) INCIDENT REPLAY — "Time-Travel Incident Recorder"
1. Timeline with scrubber over the recorded session (IndexedDB + /api/sessions): play/pause, 0.25×–4×, step ±1 decision, "jump to previous/next incident"
   (incident = mode escalation, reject burst, restart, fault change). Auto-detected incidents are listed with a one-line summary.
2. The 3D twin re-renders the exact recorded states at the scrubbed time (same component as Mission Control, fed from the recording; show a "REPLAY" watermark).
3. **Why? panel** for the selected decision: what the AI asked (req) · what the sensors reported (obstacle_m, sensor_age_ms) · how old the information was (basis_age_ms) ·
   what QNX decided (verdict, granted) · why (REASON_TEXT + rules checklist) · how long the decision took (decision_us) · what happened next (lease revoked? mode change?).
   A causal chain view links fault → rejects → mode escalation → robot stop with timestamps relative to the first cause.
4. **Audit**: re-derive every logged decision from its own fields using the same rule order as runtime/qnx/tg_policy.c: tg_evaluate (use event.mode as the mode in force; the
   stopping-envelope formula and mode ceilings come from `hello.policy`). Compare verdict/reason and granted (tolerance 0.03 m/s because distances are logged to 1 cm).
   Show "N decisions re-derived · 0 mismatches"; any mismatch is listed loudly. (A Python prototype re-derived 588 real decisions with 0 mismatches — treat anything else as a bug to investigate, not tolerate.)
5. Export incident report: self-contained HTML (inline CSS, no external requests, print-friendly) with the timeline, Why? panels, thresholds, platform, chain head.

B) EVIDENCE VAULT
1. Live chain: count + head from `chain` messages, ticking up in real time.
2. "Fetch log" sends get_log (max 5000), receives `log` frames (`raw`), shows progress, then **verifies the hash chain in the browser** with crypto.subtle (algorithm in PROTOCOL.md §4,
   identical to scripts/verify-log.mjs). Show a progress bar, the verified record count, the head, and compare the head with the live `chain` head (they agree if no new records arrived — explain
   when they legitimately differ). Unit-test against docs/sample_evidence_log.jsonl: 200 records, head d30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd.
3. **Tamper demo** on a LOCAL copy only (clearly labelled "local copy — the target's log is untouched"): flip a field, delete a record or reorder two; the verifier must pinpoint the first broken line
   and explain whether the content or the link was broken.
4. Browse the log (virtualised table, filters by ev/verdict/reason), download JSONL, copy the CLI verify command (`tickguard verify /tmp/tickguard_incidents.jsonl`).
5. "Evidence Pack" export: one HTML report — platform (uname from the target), thresholds in force, decision statistics, incident list, audit result, verification result + head, and the disclaimer
   "Demonstration evidence for a prototype. Not a safety certification."

ACCEPTANCE: replay of a 60 s session is smooth (60 fps scrub); Audit = 0 mismatches on host-sim data; verifier unit tests + a Playwright test of the tamper demo pass; reports open offline.
VERIFY: show the audit result, screenshots of Why? for a clamp, a reject and a protective-stop decision, the tamper demo catching all three edits, and the generated report files.
````

---

## PROMPT 7 — Docs, codelab, Devpost text, 3-minute video plan

````text
ROLE: Developer-advocate + technical writer. Read AGENTS.md, README.md, docs/*, docs/qnx-evidence/* (if present) and the hackathon rules below.

HACKATHON REQUIREMENTS TO SATISFY (QNX Global Hackathon): public GitHub/GitLab/Bitbucket repo with a detectable open-source LICENSE; build + run instructions naming the QNX version (8.0),
target (QEMU x86_64) and toolchain (qcc gcc_ntox86_64); a text description of features and functionality; a demo video < 3 minutes on YouTube (public) showing the project running on the
device, no third-party trademarks or copyrighted music; one category (Robotics & Medical); "evidence of QNX use" that identifies the relevant files, functions, output or demo so reviewers can verify.
Judging criteria (equal weight): Technological Implementation · Design · Potential Impact · Innovation & AI Creativity. Bonus prizes: Best use of QNX-specific technologies; Best Codelab/Tutorial.

PRODUCE
1. README.md polish: badges (tests), 20-second pitch, architecture diagram (Mermaid), quick starts, the QNX evidence table pointing at real files/functions/line ranges (verify they exist), and an honest "Limitations" section.
2. docs/codelab/index.md — a QNX-codelab-style tutorial (model it on https://qnx.github.io/codelabs/): "Build an expiring-lease safety governor on QNX with message passing and pulses".
   45–60 min, prerequisites, numbered steps each with a runnable checkpoint and expected output, concepts boxed (name_attach, MsgSend/Receive/Reply, MsgSendPulse, timers as pulses, SCHED_FIFO,
   shared-memory ring), troubleshooting, "what you learned". Every command must be one you actually ran against this repo. Mark anything you could not run.
3. docs/DEVPOST.md — the submission text: Inspiration · What it does · How we built it (QNX-specific, with file/function evidence) · Challenges · Accomplishments · What we learned · What's next ·
   Built with. Plain, concrete, no hype words, no unverified numbers: every figure is copied from docs/qnx-evidence/.
4. docs/VIDEO_SCRIPT.md — a second-by-second plan for a 2:50 video: 0:00 hook (one sentence problem), 0:15 QNX terminal proof (uname, pidin), 0:30 Mission Control with the pedestrian + blind AI scenario,
   1:00 Chaos: ai_crash + governor_kill with the dead-man, 1:30 Time-Travel replay + "Why?", 2:00 Evidence Vault tamper demo, 2:20 impact + what is real vs simulated (say it out loud),
   2:45 end card. For each beat: what is on screen, narration (short sentences), the exact commands/clicks, and the fallback if something misbehaves. Include a recording checklist
   (QEMU window visible, dashboard banner absent, platform badge reading QNX, no logos, no music).
5. docs/SUBMISSION_CHECKLIST.md mapping every rule/requirement above to its evidence (file, URL placeholder, or command) with a status column left unchecked for me to tick.
RULES: no invented claims, no screenshots of mocked data, no QNX/BlackBerry logos. Flag every place where a number or URL still has to be filled from the real QNX run.
````

---

## PROMPT 8 — Final QA (on the QNX machine, from a clean clone)

````text
ROLE: Release engineer and sceptical reviewer. Read AGENTS.md and docs/SUBMISSION_CHECKLIST.md.

DO
1. Fresh clone into a temp directory. Follow README.md literally (no tribal knowledge): host tests → qcc build → QEMU → deploy → run → bridge → dashboard. Note every step that needed a deviation and fix the docs.
2. Run `make -C tests test`, `make -C tests syntax`, `make -C tests protocol-test`, `npm test`, Playwright e2e, `npm run build` and confirm the production build has NO simulated/demo data path
   (search the bundle for "SIMULATED" feeds, hard-coded policy numbers, console.log, localhost URLs other than the configurable bridge).
3. Against the REAL QNX target run all scenarios from the Chaos Lab "Run all". Save the report to docs/qnx-evidence/. Confirm the banner is absent and the platform badge reads QNX.
4. Run the audit and the in-browser chain verification on the real log; confirm `tickguard verify` on the target agrees.
5. Repo hygiene: LICENSE visible in the GitHub "About" box, no secrets, no node_modules/build artifacts, copyright holder set, third-party licenses listed, all links in docs resolve,
   Devpost text numbers == evidence files, video script matches what the product really does today.
6. Produce a final report: what passes, what was fixed, what remains risky, and an honest list of anything that is simulated.

ACCEPTANCE: a stranger can reproduce the demo from the README in under 45 minutes. Anything I must do by hand (record the video, upload to YouTube, fill the Devpost form) is listed as a numbered checklist.
````

---

## PROMPT R — Repair loop (paste when something is broken)

````text
Something failed. Do NOT guess and do NOT change tests or thresholds to get green.
1. Reproduce: run the failing command and paste the exact output (first error first).
2. Classify the root cause: (a) QNX API/header/link mismatch, (b) protocol mismatch (compare with docs/PROTOCOL.md and docs/sample_capture.ndjson), (c) UI logic, (d) environment (WSL/KVM/network).
3. Form ONE hypothesis, add a failing test or a log line that proves it, then make the smallest fix. Re-run the full relevant suite.
4. If the fix touches runtime/qnx, also run `make -C tests test && make -C tests syntax` and explain why the change keeps the safety properties (fail-closed boot, stop-always-allowed, no blocking call in the governor).
5. If you cannot verify something on this machine, say exactly what you could not verify and what I should run.
Report: root cause, fix, evidence, and anything still uncertain.
````

---

## Why this prompt pack is built this way

* **The dangerous part is already done and tested** (policy, governor core, actuator dead-man, hash chain, protocol). Agents tend to hallucinate QNX C; here they only have to *compile and repair* it against the real SDK.
* **The UI is bound to a written protocol, fixtures and a host simulator**, so Antigravity can iterate for hours without QNX — and the UI itself refuses to look "live" when it is not on QNX.
* **Every prompt has acceptance criteria that can fail**: scenario scripts that PASS/FAIL against telemetry, an audit that re-derives each decision, a browser-side chain verifier with known-good vectors.
* **The judging criteria are encoded**: Technological Implementation (real QNX primitives + evidence), Design (the specified design language and hero screen), Potential Impact (replay, audit, evidence pack), Innovation (Temporal Command Leasing, dead-man chain, AI-ghost visual).
