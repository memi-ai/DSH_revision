#!/usr/bin/env bash
# Stop the dsh UI processes listening on the given ports (default: 3080 3081).
# Killing only the wrapper process is not enough: the node child keeps the port,
# and the next start fails with EADDRINUSE.
set -uo pipefail

PORTS=("$@")
if [ "${#PORTS[@]}" -eq 0 ]; then
  PORTS=(3080 3081)
fi

PATTERN=":($(printf '%s|' "${PORTS[@]}" | sed 's/|$//'))\s+.*LISTENING"

for PORT in "${PORTS[@]}"; do
  for PID in $(netstat -ano 2>/dev/null | grep -E ":${PORT}\s+.*LISTENING" | awk '{print $NF}' | sort -u); do
    echo "port ${PORT} -> PID ${PID}"
    taskkill //PID "$PID" //F >/dev/null 2>&1 && echo "  killed"
  done
done

echo "still listening:"
netstat -ano 2>/dev/null | grep -E "$PATTERN" || echo "  none"
