# TICKGUARD Bridge (`@tickguard/bridge`)

Small, strict Node.js relay between the TICKGUARD QNX TCP gateway (`:9000`, NDJSON) and browser clients (`WebSocket /ws`), with session recording and health/replay HTTP endpoints.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `TG_TARGET` | `127.0.0.1:9000` | Target QNX gateway or host-sim `host:port` |
| `HOST` | `127.0.0.1` | HTTP/WebSocket bind interface |
| `PORT` | `8787` | HTTP/WebSocket listen port |
| `SESSION_DIR` | `./sessions` | Directory for recorded `<ISO-start>.ndjson` session files (rotates at 100 MB) |

### Binding to `0.0.0.0`

By default the bridge listens only on loopback (`127.0.0.1:8787`). To expose the bridge across a LAN, VM, or WSL2/Windows boundary, set `HOST=0.0.0.0`:

```bash
HOST=0.0.0.0 PORT=8787 TG_TARGET=<qnx-target-ip>:9000 npm run dev:bridge
```

## Endpoints

- `ws://<HOST>:<PORT>/ws` — live target stream (`bridge`, `snapshot`, forwarded target messages, reconstructed `log` lines, validated commands upstream)
- `GET /api/health` — link state (`connected`), `last_state_age_ms`, message/command counters, `malformed_lines`, active session ID
- `GET /api/sessions` — lists recorded `.ndjson` sessions in `SESSION_DIR`
- `GET /api/sessions/:id` — streams a recorded session file (strict filename validation, no path traversal)

## Running

```bash
npm run dev:hostsim   # terminal 1 (Linux/WSL): starts tests/build/host-sim on :9000
npm run dev:bridge    # terminal 2: starts the bridge on 127.0.0.1:8787
npm test              # runs protocol build + Vitest suite
```
