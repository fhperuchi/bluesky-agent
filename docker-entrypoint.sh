#!/bin/sh
set -e

echo "=========================================================="
echo " 🛡️ Starting Bluesky Security Dashboard & Valkey Stack"
echo "=========================================================="

# Ensure Valkey data directory exists
mkdir -p /data

# Start Valkey server daemon on 127.0.0.1:6379
echo "[Entrypoint] Launching Valkey server..."
valkey-server --daemonize yes --dir /data --appendonly yes --protected-mode no --bind 127.0.0.1

# Wait for Valkey to become ready
echo "[Entrypoint] Checking Valkey connection..."
READY=0
for i in $(seq 1 30); do
  if valkey-cli -h 127.0.0.1 ping | grep -q "PONG"; then
    echo "[Entrypoint] Valkey is ready!"
    READY=1
    break
  fi
  sleep 0.2
done

if [ "$READY" -ne 1 ]; then
  echo "[Entrypoint] Warning: Valkey did not respond to PING within timeout."
fi

# If ENABLE_FIREHOSE is set to "true" or "1", start the firehose listener with background supervisor
if [ "$ENABLE_FIREHOSE" = "true" ] || [ "$ENABLE_FIREHOSE" = "1" ]; then
  echo "[Entrypoint] Starting Bluesky security firehose monitor with supervisor..."
  (
    while true; do
      node --import tsx src/security-firehose.ts
      EXIT_CODE=$?
      echo "[Supervisor] Firehose process exited with code $EXIT_CODE. Restarting in 5s..."
      sleep 5
    done
  ) &
fi

# Set default PORT if not provided by host platform
export PORT="${PORT:-3001}"
export VALKEY_URL="${VALKEY_URL:-valkey://127.0.0.1:6379}"

echo "[Entrypoint] Starting TypeFerry Dashboard server on port $PORT..."
exec node --import tsx src/dashboard-server.ts
