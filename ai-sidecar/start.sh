#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
python_bin=${NEXCV_PYTHON:-python3}
if [[ -z ${NEXCV_PYTHON:-} && -x .venv/bin/python ]]; then
  python_bin=.venv/bin/python
fi
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
exec "$python_bin" main.py
