#!/usr/bin/env bash
# Local demo only. Its MongoDB and seed data are disposable.
set -euo pipefail
cd "$(dirname "$0")"
root=$PWD
backend_port=${PORT:-3000}
frontend_port=${NEXCV_WEB_PORT:-5173}
sidecar_port=${AI_SIDECAR_PORT:-8001}
mongo_port=${NEXCV_MONGO_PORT:-27017}
export PORT=$backend_port AI_SIDECAR_PORT=$sidecar_port NEXCV_MONGO_PORT=$mongo_port
export VITE_API_URL="http://127.0.0.1:$backend_port/api" VITE_SOCKET_URL="http://127.0.0.1:$backend_port"
export AI_SIDECAR_URL="http://127.0.0.1:$sidecar_port"
export CORS_ORIGIN="${CORS_ORIGIN:-http://localhost:$frontend_port,http://127.0.0.1:$frontend_port}"
export VITE_USE_MOCK=false
logs=$(mktemp -d /tmp/nexcv.XXXXXXXX)
echo "Nhật ký được ghi trong $logs"
echo "Chế độ demo dùng MongoDB tạm. Dữ liệu sẽ mất khi dừng."
for tool in node npm curl setsid; do
  command -v "$tool" >/dev/null || { echo "Cần cài $tool"; exit 1; }
done
command -v antiword >/dev/null || echo 'Thiếu Antiword. Hãy dùng PDF hoặc DOCX.'
[[ -x backend/node_modules/.bin/nest && -x frontend/node_modules/.bin/vite ]] ||
  { echo 'Chạy npm ci trong backend và frontend trước.'; exit 1; }

check_port() {
  node -e '
    const port = Number(process.argv[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) process.exit(1);
    const server = require("node:net").createServer();
    server.on("error", () => process.exit(1));
    server.listen(port,"127.0.0.1", () => server.close());' "$1"
}
wait_http() {
  local pid=$1 url=$2 timeout=$3 i
  for ((i=0; i<timeout; i++)); do
    kill -0 "$pid" 2>/dev/null || return 1
    if curl -fs --max-time 2 "$url" >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
for port in "$backend_port" "$frontend_port" "$mongo_port"; do
  check_port "$port" || { echo "Cổng $port không khả dụng"; exit 1; }
done

children=()
stop_demo() {
  trap - EXIT INT TERM
  for pid in "${children[@]}"; do
    kill -TERM -- "-$pid" 2>/dev/null || true
  done
  wait || true
}
trap stop_demo EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export SCORING_VERSION=${SCORING_VERSION:-v3}
if [[ $SCORING_VERSION =~ ^v[12]$ && ${AI_SIDECAR_ENABLED:-true} != false ]] && check_port "$sidecar_port"; then
  setsid bash ai-sidecar/start.sh >"$logs/ai.log" 2>&1 &
  ai_pid=$!
  children+=("$ai_pid")
  if wait_http "$ai_pid" "$AI_SIDECAR_URL/health" 90; then
    echo "AI $AI_SIDECAR_URL/health"
    curl -fs --max-time 3 "$AI_SIDECAR_URL/health" || true
    echo
  else
    export AI_SIDECAR_ENABLED=false
  fi
else
  export AI_SIDECAR_ENABLED=false
fi
if [[ ${AI_SIDECAR_ENABLED:-true} == false ]]; then
  echo 'AI Sidecar tắt hoặc cổng không khả dụng. Chỉ dùng bộ tính điểm NestJS.'
fi

cd "$root/backend"
setsid node start-local.js >"$logs/backend.log" 2>&1 &
backend_pid=$!
children+=("$backend_pid")
wait_http "$backend_pid" "http://127.0.0.1:$backend_port/api" 120 ||
  { echo "MongoDB hoặc backend không sẵn sàng. Xem $logs/backend.log"; exit 1; }
echo "Backend $VITE_API_URL"
cd "$root/frontend"
setsid node_modules/.bin/vite --host 127.0.0.1 --port "$frontend_port" --strictPort >"$logs/frontend.log" 2>&1 &
web_pid=$!
children+=("$web_pid")
wait_http "$web_pid" "http://127.0.0.1:$frontend_port/" 30 ||
  { echo "Frontend không sẵn sàng. Xem $logs/frontend.log"; exit 1; }
echo "Frontend http://127.0.0.1:$frontend_port"
echo 'Nhấn Ctrl+C để dừng demo.'
wait -n "$backend_pid" "$web_pid"
