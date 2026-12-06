#!/usr/bin/env bash
# Run the real gateway + recorder on Linux/WSL with the portable cores (NO QNX). For UI development only.
set -euo pipefail
cd "$(dirname "$0")/../tests"
make host-sim
echo "host-sim listening on TCP :9000  (platform will say Linux - the UI must show a 'NOT QNX' banner)"
exec ./build/host-sim "$@"
