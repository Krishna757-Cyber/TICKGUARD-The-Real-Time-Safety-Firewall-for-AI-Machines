# QNX Global Hackathon — Submission Checklist

Tick every box `[x]` only after running on the live QNX SDP 8.0 (`QEMU x86_64`) host and verifying exact public links.

## 1. Repository, Licensing & Build Requirements

| Status | Requirement | Verified Evidence / Artifact | Notes / Action Needed Before Submit |
|---|---|---|---|
| [ ] | Public GitHub / GitLab / Bitbucket repository URL | `[FILL: https://github.com/<user>/tickguard]` | Confirm repository visibility is **Public** |
| [ ] | Detectable open-source license at repo root & third-party notices | [`LICENSE`](../LICENSE), [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md), [`.gitignore`](../.gitignore) | Verify GitHub sidebar detects `MIT license`, copyright holder is accurate, and no `node_modules`/`dist` build artifacts are committed |
| [ ] | Explicit QNX version (`8.0`), target (`QEMU x86_64`), & toolchain (`qcc gcc_ntox86_64`) | [`README.md`](../README.md), [`docs/QNX_SETUP.md`](QNX_SETUP.md), [`runtime/qnx/Makefile`](../runtime/qnx/Makefile#L12-L21) | Present across README, Makefile, Devpost, and Codelab |
| [ ] | Project builds natively with `qcc -Vgcc_ntox86_64` | [`runtime/qnx/Makefile`](../runtime/qnx/Makefile), [`docs/qnx-evidence/`](qnx-evidence/README.md) | Run `source ~/qnx800/qnxsdp-env.sh && make -C runtime/qnx` on QNX host; save `file tickguard` output & any patches to `docs/qnx-evidence/build-fixes.md` |
| [ ] | C pure-logic unit + scenario + protocol suites pass | [`tests/Makefile`](../tests/Makefile) | Run `make -C tests test && make -C tests syntax && make -C tests protocol-test` on Linux/WSL2 `gcc` host |
| [ ] | Bridge + Dashboard typecheck, offline build, unit tests & e2e pass | [`package.json`](../package.json), [`bridge/`](../bridge/), [`dashboard/`](../dashboard/) | Already verified locally (`typecheck`, `vite build`, `17` bridge tests / `1` host-sim skipped, `27` dashboard unit, `4` Playwright e2e); re-run after final clean clone |

---

## 2. QNX Usage Evidence & Honest Disclosure

| Status | Requirement | Verified Evidence / Artifact | Notes / Action Needed Before Submit |
|---|---|---|---|
| [ ] | Identifies specific QNX APIs, files, functions & outputs | [`README.md` ("QNX Evidence Table")](../README.md#qnx-evidence-table-verified-source-references) | Every file path, function name, and line range verified against [`runtime/qnx/`](../runtime/qnx/) |
| [ ] | Real target captures saved in `docs/qnx-evidence/` | [`docs/qnx-evidence/README.md`](qnx-evidence/README.md) | Populate raw `uname -a`, `pidin -p tickguard`, `/dev/name/local`, latency histogram (`p50`/`p95`/`p99`), and `incident-log.jsonl` from QNX QEMU run |
| [ ] | All Devpost numbers sourced strictly from `docs/qnx-evidence/` | [`docs/DEVPOST.md`](DEVPOST.md) | Fill every `[FILL FROM docs/qnx-evidence/...]` marker once Prompt 1 + QEMU chaos runs are captured |
| [ ] | No claims of safety certification (ISO 26262, IEC 62304, etc.) | [`README.md`](../README.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`dashboard/src/utils/reportExports.ts`](../dashboard/src/utils/reportExports.ts) | Non-certification disclaimer present in code, README, Devpost, video script, and HTML Evidence Packs |
| [ ] | Offline-first dashboard (no CDN / external runtime requests) | [`dashboard/e2e/foundation.spec.ts`](../dashboard/e2e/foundation.spec.ts), [`dashboard/e2e/replayAndEvidence.spec.ts`](../dashboard/e2e/replayAndEvidence.spec.ts) | Verified `@fontsource` bundled fonts + zero external requests in Playwright |

---

## 3. Demo Video (< 3 Minutes, Public YouTube)

| Status | Requirement | Verified Evidence / Artifact | Notes / Action Needed Before Submit |
|---|---|---|---|
| [ ] | YouTube public demo video uploaded (`< 3:00` runtime) | `[FILL: https://youtu.be/...]` | Record following [`docs/VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) (`2:50` target) |
| [ ] | Video shows QNX 8.0 target terminal + dashboard live | [`docs/VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) | Confirm QEMU window visible, `uname`/`pidin` shown, top banner **absent**, platform badge reads **`QNX`** |
| [ ] | No third-party trademarks, QNX/BlackBerry logos, or copyrighted music | `AGENTS.md §6`, [`docs/VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md) | Audit all slides, UI screenshots, and audio track cleanly before upload |
| [ ] | Mock/chaos build note respected (`AGENTS.md §1`) | `TG_FAULT_INJECTION` flag & UI labels | Verify production/demo compliance per hackathon rules |

---

## 4. Devpost Form Fields & Judging Alignment

| Status | Requirement | Verified Evidence / Artifact | Notes / Action Needed Before Submit |
|---|---|---|---|
| [ ] | Correct category selected: **Robotics & Medical** | [`docs/DEVPOST.md`](DEVPOST.md) | Select `Robotics & Medical` only (one category rule) |
| [ ] | Written description of features & functionality pasted | [`docs/DEVPOST.md`](DEVPOST.md) | Inspect plain concrete copy + replace `[FILL ...]` fields |
| [ ] | Bonus Prize 1 — **Best use of QNX-specific technologies** | [`runtime/qnx/`](../runtime/qnx/), [`README.md`](../README.md#qnx-evidence-table-verified-source-references) | Highlights `name_attach`, `MsgSend`/`MsgReceive`/`MsgReply`, `MsgSendPulse`, pulse timers, `SCHED_FIFO` preemption, `ClockCycles()`, `mlockall`, lock-free shm ring |
| [ ] | Bonus Prize 2 — **Best Codelab / Tutorial** | [`docs/codelab/index.md`](codelab/index.md) | Link directly to `/docs/codelab/index.md` on Devpost (or GitHub Pages URL `[FILL if hosted]`) |
| [ ] | Judging Pillar: **Technological Implementation** | Pure-C policy + multi-process QNX runtime + TypeScript relay + Vite/R3F dashboard | Clean unit + integration test parity verified |
| [ ] | Judging Pillar: **Design** | "OLED Mission Control" UI (`violet` = AI proposed, `cyan` = QNX decided, instant forensic readouts, 3D + 2D fallback) | Verified across screenshots + accessibility audit in Playwright |
| [ ] | Judging Pillar: **Potential Impact** | Expiring leases + independent envelopes + tamper-evident audit apply broadly to clinical/warehouse robotics | Clear threat boundary & limitations stated honestly |
| [ ] | Judging Pillar: **Innovation & AI Creativity** | Untrusted-AI firewall + Temporal Command Leasing + interactive local Tamper Demo + zero-mismatch browser re-derivation | Demonstrated end-to-end across Replay + Evidence Vault |
