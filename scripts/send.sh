#!/usr/bin/env bash
# Send one command to the gateway:  scripts/send.sh <target-ip> '{"cmd":"fault","name":"ai_delay","enable":true}'
# (needs netcat). Replies are printed for 1 second.
set -euo pipefail
ip="${1:?target ip}"; cmd="${2:?json command}"
{ printf '%s\n' "$cmd"; sleep 1; } | nc "$ip" 9000 | grep -E '"type":"(ack|error|pong|fault)"' || true
