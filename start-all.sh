#!/bin/bash
# ============================================================
# NexCV — Khởi động toàn bộ hệ thống
# ============================================================
# Chạy: bash start-all.sh
# Dừng: Ctrl+C (tắt tất cả tiến trình)
# ============================================================

set -e
REPO_ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND_DIR="$REPO_ROOT/backend"
FRONTEND_DIR="$REPO_ROOT/frontend"
SIDECAR_DIR="$REPO_ROOT/ai-sidecar"

echo ""
echo "╔══════════════════════════════════════════════╗"
echo "║          NexCV — AI-Powered CV Platform       ║"
echo "║  Backend :3000 | Sidecar :8001 | Frontend :5173 ║"
echo "╚══════════════════════════════════════════════╝"
echo ""

# ── Hàm dọn dẹp khi thoát ───────────────────────────────
cleanup() {
  echo ""
  echo "🛑 Đang tắt tất cả tiến trình..."
  kill $SIDECAR_PID $BACKEND_PID $FRONTEND_PID 2>/dev/null || true
  wait 2>/dev/null
  echo "✅ Đã tắt."
}
trap cleanup EXIT INT TERM

# ── 1. Python AI Sidecar ─────────────────────────────────
echo "🐍 [1/3] Khởi động Python AI Sidecar (port 8001)..."
echo "    Models: all-MiniLM-L6-v2 + yashpwr/resume-ner-bert-v2"
echo "    (Lần đầu tải model ~500MB — có thể mất vài phút)"
echo ""
cd "$SIDECAR_DIR"
# Dùng setsid để tách process khỏi terminal session (tránh bị kill khi shell exit)
# HF_HUB_OFFLINE=1: load từ cache local, không cần mạng
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 setsid python3 main.py > /tmp/nexcv-sidecar.log 2>&1 &
SIDECAR_PID=$!

# Chờ sidecar sẵn sàng (timeout 120s vì cần download model)
echo "    ⏳ Chờ sidecar tải models..."
SIDECAR_READY=false
for i in $(seq 1 120); do
  sleep 1
  if curl -sf http://localhost:8001/health > /dev/null 2>&1; then
    SIDECAR_READY=true
    echo "    ✅ AI Sidecar sẵn sàng (sau ${i}s)"
    break
  fi
  if ! kill -0 $SIDECAR_PID 2>/dev/null; then
    echo "    ❌ Sidecar bị crash! Xem log: /tmp/nexcv-sidecar.log"
    break
  fi
done

if [ "$SIDECAR_READY" = false ]; then
  echo ""
  echo "    ⚠️  Sidecar không sẵn sàng sau 120s — tiếp tục không có HuggingFace."
  echo "    Backend vẫn hoạt động với TF-IDF + KNN + BM25 + Expert System."
  echo "    Log sidecar: /tmp/nexcv-sidecar.log"
fi

# ── 2. NestJS Backend ─────────────────────────────────────
echo ""
echo "🏗️  [2/3] Khởi động NestJS Backend (port 3000)..."
cd "$BACKEND_DIR"
node start-local.js > /tmp/nexcv-backend.log 2>&1 &
BACKEND_PID=$!

# Chờ backend sẵn sàng
echo "    ⏳ Chờ NestJS khởi động..."
for i in $(seq 1 60); do
  sleep 1
  if curl -sf http://localhost:3000/api > /dev/null 2>&1; then
    echo "    ✅ Backend sẵn sàng (sau ${i}s)"
    break
  fi
done

# ── 3. Frontend ───────────────────────────────────────────
echo ""
echo "🌐 [3/3] Khởi động Frontend (port 5173)..."
cd "$FRONTEND_DIR"
npm run dev > /tmp/nexcv-frontend.log 2>&1 &
FRONTEND_PID=$!
sleep 3

# ── Trạng thái ────────────────────────────────────────────
echo ""
echo "════════════════════════════════════════════════"
echo "✅ Tất cả dịch vụ đã chạy!"
echo ""
echo "   Frontend  → http://localhost:5173"
echo "   Backend   → http://localhost:3000/api"
echo "   AI Sidecar→ http://localhost:8001/health"
echo ""
echo "   Demo accounts:"
echo "   👤 demo@nexcv.vn / demo123       (ứng viên)"
echo "   🏢 employer@nexcv.vn / demo123   (nhà tuyển dụng)"
echo "   ⚙️  admin@nexcv.vn / admin123     (admin)"
echo ""
echo "   Logs:"
echo "   tail -f /tmp/nexcv-sidecar.log   (AI Sidecar)"
echo "   tail -f /tmp/nexcv-backend.log   (NestJS)"
echo "   tail -f /tmp/nexcv-frontend.log  (Vite)"
echo ""
echo "   Nhấn Ctrl+C để tắt tất cả"
echo "════════════════════════════════════════════════"

# Giữ script chạy
wait
