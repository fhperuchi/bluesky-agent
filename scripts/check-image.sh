#!/usr/bin/env bash
# Build the image and start it the way the Helm chart does: as UID 1000, without privileges.
set -euo pipefail
cd "$(dirname "$0")/.."

image=bluesky-agent:check
run="bluesky-agent-check-$$"
cleanup() {
  docker rm -f "$run-dashboard" "$run-valkey" >/dev/null 2>&1 || true
  docker network rm "$run" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker build -t "$image" .

restricted=(--user 1000 --cap-drop ALL --security-opt no-new-privileges)
echo "The firehose must be able to write to /app"
docker run --rm "${restricted[@]}" --entrypoint sh "$image" -c 'echo test >> /app/vulnerabilities.jsonl'

docker network create "$run" >/dev/null
docker run -d --name "$run-valkey" --network "$run" valkey/valkey:8-alpine >/dev/null
docker run -d --name "$run-dashboard" --network "$run" "${restricted[@]}" \
  -e PORT=3001 -e "VALKEY_URL=valkey://$run-valkey:6379" \
  --entrypoint node "$image" --import tsx src/dashboard-server.ts >/dev/null

echo "The dashboard must answer and reach Valkey"
for _ in $(seq 1 30); do
  if docker exec "$run-dashboard" node -e \
    "fetch('http://127.0.0.1:3001/api/stats').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; then
    echo "The image works"
    exit 0
  fi
  sleep 1
done
docker logs "$run-dashboard"
echo "The dashboard did not start" >&2
exit 1
