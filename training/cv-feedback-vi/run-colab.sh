#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")" && pwd)
session="${NEXCV_COLAB_SESSION:-nexcv-fit-cli}"
run_name="${NEXCV_COLAB_RUN_NAME:-fit-balanced-01}"
steps="${NEXCV_COLAB_STEPS:-200}"
output="$root/outputs/colab-cli"
data="$root/data/cv-jd/fit.jsonl"
adapter="${NEXCV_COLAB_ADAPTER:-$root/adapters/step-400/adapter-step-400.zip}"
colab=(uvx --quiet --from google-colab-cli==0.8.1 colab)

usage() {
    printf 'Dùng: %s {connect|prepare|train|status|stop}\n' "$0"
}

ensure_runtime() {
    local status
    if status=$("${colab[@]}" status -s "$session" 2>&1); then
        printf '%s\n' "$status"
    elif [[ "$status" == *"Session '$session' not found."* ]]; then
        "${colab[@]}" new -s "$session" --gpu T4
    else
        printf '%s\n' "$status" >&2
        return 1
    fi
}

check_gpu() {
    "${colab[@]}" exec -s "$session" --timeout 60 <<'PY'
import torch

if not torch.cuda.is_available():
    raise RuntimeError("Runtime Colab chưa có GPU CUDA.")
print("GPU:", torch.cuda.get_device_name(0))
PY
}

ensure_drive() {
    local status
    status=$("${colab[@]}" exec -s "$session" --timeout 60 <<'PY'
from pathlib import Path
print("NEXCV_DRIVE_MOUNTED" if Path("/content/drive/MyDrive").is_dir() else "NEXCV_DRIVE_NOT_MOUNTED")
PY
)
    if [[ "$status" != *NEXCV_DRIVE_MOUNTED* ]]; then
        "${colab[@]}" drivemount -s "$session"
    fi

    "${colab[@]}" exec -s "$session" --timeout 60 <<'PY'
from pathlib import Path

if not Path("/content/drive/MyDrive").is_dir():
    raise RuntimeError("Google Drive chưa được gắn vào runtime.")
PY
}

stage_file() {
    local source=$1 name=$2 compress=$3 checksum status payload remote_stage piece
    local chunk_count=0 pieces=()
    checksum=$(sha256sum "$source")
    checksum=${checksum%% *}
    status=$("${colab[@]}" exec -s "$session" --timeout 60 \
        --env "NEXCV_FILE=$name" --env "NEXCV_SHA256=$checksum" <<'PY'
import hashlib
import os
from pathlib import Path

path = Path("/content") / os.environ["NEXCV_FILE"]
if path.is_file():
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() == os.environ["NEXCV_SHA256"]:
            print("NEXCV_FILE_READY")
PY
)
    if [[ "$status" == *NEXCV_FILE_READY* ]]; then
        printf 'Đã có %s trên runtime, SHA-256 khớp.\n' "$name"
        return
    fi

    remote_stage="nexcv-${checksum:0:16}-$name.part"
    if [[ "$compress" == yes ]]; then
        payload="$scratch/$name.gz"
        gzip -c "$source" > "$payload"
        split -b 6M -d -a 3 "$payload" "$scratch/$name.chunk-"
        pieces=("$scratch/$name.chunk-"*)
        chunk_count=${#pieces[@]}
        for piece in "${pieces[@]}"; do
            "${colab[@]}" upload -s "$session" "$piece" "content/$remote_stage-${piece##*-}"
        done
    else
        "${colab[@]}" upload -s "$session" "$source" "content/$remote_stage"
    fi
    "${colab[@]}" exec -s "$session" --timeout 120 \
        --env "NEXCV_FILE=$name" --env "NEXCV_SHA256=$checksum" \
        --env "NEXCV_STAGE=$remote_stage" --env "NEXCV_CHUNKS=$chunk_count" <<'PY'
import gzip
import hashlib
import os
import shutil
from pathlib import Path

root = Path("/content")
stage = root / os.environ["NEXCV_STAGE"]
chunks = [stage.with_name(f"{stage.name}-{i:03d}") for i in range(int(os.environ["NEXCV_CHUNKS"]))]
candidate = stage
if chunks:
    with stage.open("wb") as compressed:
        for chunk in chunks:
            with chunk.open("rb") as source:
                shutil.copyfileobj(source, compressed)
    candidate = stage.with_suffix(".unpacked")
    with gzip.open(stage, "rb") as compressed, candidate.open("wb") as output:
        shutil.copyfileobj(compressed, output)
with candidate.open("rb") as file:
    if hashlib.file_digest(file, "sha256").hexdigest() != os.environ["NEXCV_SHA256"]:
        raise ValueError("SHA-256 tệp trên runtime không khớp với bản local.")
candidate.replace(root / os.environ["NEXCV_FILE"])
if chunks:
    stage.unlink()
    for chunk in chunks:
        chunk.unlink()
print("Đã xác minh:", os.environ["NEXCV_FILE"])
PY
}

prepare() {
    if [[ ! -f "$data" || ! -f "$adapter" ]]; then
        printf 'Thiếu dữ liệu hoặc adapter: %s, %s\n' "$data" "$adapter" >&2
        return 1
    fi
    scratch=$(mktemp -d)
    trap 'rm -f -- "$scratch/fit.jsonl.gz" "$scratch"/fit.jsonl.chunk-*; rmdir -- "$scratch"' EXIT
    ensure_runtime
    check_gpu
    ensure_drive
    stage_file "$data" fit.jsonl yes
    stage_file "$adapter" adapter-step-400.zip no
}

download_results() {
    local export_id
    export_id=$(basename -- "$run_dir")
    "${colab[@]}" exec -s "$session" --timeout 60 \
        --env "NEXCV_COLAB_RUN_NAME=$run_name" --env "NEXCV_EXPORT_ID=$export_id" <<'PY'
import os
import shutil
from pathlib import Path

run = Path("/content/drive/MyDrive/cv-feedback-vi") / os.environ["NEXCV_COLAB_RUN_NAME"]
prefix = Path("/content") / f"nexcv-{os.environ['NEXCV_EXPORT_ID']}"
checkpoints = [
    path for path in (run / "checkpoints").glob("checkpoint-*")
    if path.name.removeprefix("checkpoint-").isdecimal() and (path / "trainer_state.json").is_file()
]
latest = max(checkpoints, key=lambda path: int(path.name.removeprefix("checkpoint-")))
shutil.copyfile(run / "cv-feedback-vi-adapter.zip", prefix.with_suffix(".zip"))
shutil.copyfile(latest / "trainer_state.json", prefix.with_suffix(".json"))
print("Đã chuẩn bị kết quả của", latest.name)
PY
    "${colab[@]}" download -s "$session" "content/nexcv-$export_id.zip" "$run_dir/cv-feedback-vi-adapter.zip"
    "${colab[@]}" download -s "$session" "content/nexcv-$export_id.json" "$run_dir/trainer_state.json"
}

if [[ ! "$session" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ || ! "$run_name" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]]; then
    printf 'Tên runtime và thư mục chạy chỉ dùng chữ cái, số, dấu gạch ngang hoặc gạch dưới.\n' >&2
    exit 2
fi
if [[ ! "$steps" =~ ^[1-9][0-9]*$ ]]; then
    printf 'NEXCV_COLAB_STEPS phải là số nguyên dương.\n' >&2
    exit 2
fi

case "${1:-}" in
    status) exec "${colab[@]}" status -s "$session" ;;
    stop) exec "${colab[@]}" stop -s "$session" ;;
    connect|prepare|train) ;;
    *) usage; exit 2 ;;
esac

mkdir -p "$output"
exec 9>"$output/$session.lock"
if ! flock -n 9; then
    printf 'Runtime %s đang được một lệnh khác sử dụng.\n' "$session" >&2
    exit 1
fi

case "$1" in
    connect)
        ensure_runtime
        check_gpu
        ;;
    prepare)
        prepare
        ;;
    train)
        if [[ "${NEXCV_COLAB_PREFLIGHT_DONE:-0}" != 1 ]]; then
            prepare
        fi
        if [[ -n "${NEXCV_COLAB_OUTPUT_DIR:-}" ]]; then
            run_dir=$(realpath -- "$NEXCV_COLAB_OUTPUT_DIR")
            if [[ "$run_dir" != "$output"/run-* || ! -d "$run_dir" || -e "$run_dir/train.ipynb" ]]; then
                printf 'Thư mục kết quả phải là thư mục run mới trong %s.\n' "$output" >&2
                exit 1
            fi
        else
            run_dir=$(mktemp -d "$output/run-XXXXXX")
        fi
        cp -- "$root/train.ipynb" "$run_dir/train.ipynb"
        printf 'Notebook và log sẽ được lưu trong %s\n' "$run_dir"
        "${colab[@]}" exec -s "$session" --timeout 0 -f "$run_dir/train.ipynb" \
            --env NEXCV_COLAB_CLI=1 --env "NEXCV_COLAB_RUN_NAME=$run_name" \
            --env "NEXCV_COLAB_STEPS=$steps" \
            --env "NEXCV_COLAB_CHECKPOINT_KEEP=${NEXCV_COLAB_CHECKPOINT_KEEP:-2}" \
            --env "NEXCV_COLAB_EXPECTED_STEP=${NEXCV_COLAB_EXPECTED_STEP:-}" 2>&1 | tee "$run_dir/train.log"
        download_results
        printf 'Đã tải ZIP và trainer_state.json về %s\n' "$run_dir"
        printf 'ZIP và checkpoint được lưu ở Drive: MyDrive/cv-feedback-vi/%s/\n' "$run_name"
        ;;
esac
