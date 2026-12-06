# AGENTS.md — rules for any AI agent working in this repository

TICKGUARD is an entry to the **QNX Global Hackathon** (QNX SDP 8.0). Judges check that it *genuinely builds for and runs on QNX 8.0*.
Read `README.md`, `docs/ARCHITECTURE.md` and `docs/PROTOCOL.md` before changing anything.

## Non-negotiable rules
1. **Truth over polish.** Never invent, hard-code, smooth or "fill in" a number shown to the user. Every value on screen comes from a
   protocol message. If a value is missing show `—`. Mock data is allowed **only** behind an explicit `SIMULATED` label and must never
   be reachable in the production build used for the demo video.
2. **The browser never makes a safety decision.** Safety logic lives only in `runtime/qnx` (C, runs on QNX). The bridge and dashboard are
   observers plus a test harness. Do not duplicate policy logic in the UI except for the read-only *audit* re-derivation described in `docs/PROTOCOL.md`.
3. **Platform honesty.** When `hello.platform.sysname !== "QNX"` the UI shows a persistent red banner `NOT RUNNING ON QNX — HOST SIMULATION`.
   When the link drops show `LINK LOST` and grey out all live values — never leave the last value looking live.
4. **Do not rewrite `runtime/qnx/tg_policy.c`, `tg_core.c`, `tg_events.h`, `tg_json.c`.** You may fix compile errors reported by `qcc`
   with minimal patches. Never change a threshold or an expectation in a test just to make it pass. Keep `make -C tests test` green.
5. **No claims of certification** (ISO 26262, IEC 62304, …). Thresholds are illustrative prototype parameters. QEMU timings show relative
   behaviour, not hardware guarantees.
6. **No QNX / BlackBerry logos, third-party trademarks or copyrighted music** in the UI, repo assets or demo video (hackathon rule). The word "QNX" in text is fine.
7. **Offline-first.** No CDN or runtime network calls from the dashboard (self-host fonts with `@fontsource`). The demo must work with the network unplugged.
8. Keep a public, MIT-licensed, open-source repo. Every new dependency must be MIT/Apache/BSD/ISC.

## Working style
* Plan first (list files you will create), then implement in small commits (`feat:`, `fix:`, `docs:`, `test:`).
* After each task run the relevant tests and show the output. Use the browser tool to load the dashboard, take screenshots and check the
  console is free of errors and warnings before saying "done".
* If something cannot be verified on this machine (QNX, QEMU, KVM) **say so explicitly**; do not simulate success.
* Prefer boring, readable code with types over clever code. TypeScript `strict: true`. No `any` in protocol handling.

## Useful commands
```
make -C tests test            # unit + scenario tests (host)
make -C tests protocol-test   # end-to-end protocol test against host-sim (~90 s)
make -C tests syntax          # type-check QNX files against stubs
scripts/hostsim.sh            # real gateway+recorder on :9000 without QNX (UI dev only)
node scripts/verify-log.mjs docs/sample_evidence_log.jsonl
```
