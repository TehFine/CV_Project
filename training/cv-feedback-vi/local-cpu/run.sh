#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
python="$here/.venv/bin/python"
if [[ ! -x $python ]]; then
  echo "Chưa cài môi trường CPU. Xem $here/README.md" >&2
  exit 1
fi
export HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 TOKENIZERS_PARALLELISM=false
export OPENBLAS_NUM_THREADS=1 MALLOC_ARENA_MAX=2
exec nice -n 10 "$python" -u "$here/fit_cpu.py" "$@"
