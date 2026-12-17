#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")" && pwd)
output="$root/outputs/colab-cli"

if [[ "${1:-}" == _worker ]]; then
    job_dir=$2
    thread_id=$3
    export NEXCV_COLAB_OUTPUT_DIR="$job_dir"

    job_exit=0
    "$root/run-colab.sh" train > "$job_dir/job.log" 2>&1 || job_exit=$?
    printf '%s\n' "$job_exit" > "$job_dir/exit-code"

    if [[ "$job_exit" == 0 ]]; then
        message="Job Colab đã hoàn tất. Đọc $job_dir/trainer_state.json và tóm tắt macro-F1, recall B/C theo checkpoint. ZIP và notebook kết quả ở $job_dir. Không tự mở thêm đợt train."
    else
        message="Job Colab kết thúc với mã lỗi $job_exit. Đọc $job_dir/job.log để báo bước bị lỗi và kiểm tra checkpoint còn dùng được. Không tự chạy lại đợt train."
    fi
    if ! codex queue --thread "$thread_id" --resume --message "$message" > "$job_dir/notification.log" 2>&1; then
        printf 'Không gửi được thông báo Codex. Xem %s\n' "$job_dir/notification.log" >&2
        if [[ "$job_exit" == 0 ]]; then
            exit 1
        fi
    fi
    exit "$job_exit"
fi

thread_id="${1:-${CODEX_THREAD_ID:-}}"
if [[ ! "$thread_id" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]; then
    printf 'Dùng: %s [UUID cuộc trò chuyện Codex]\n' "$0" >&2
    exit 2
fi

mkdir -p -- "$output"
job_dir=$(mktemp -d "$output/run-XXXXXX")
unit="nexcv-colab-$(basename -- "$job_dir")"
systemd-run --user --collect --property=Type=exec --unit="$unit" \
    --working-directory="$root" \
    --setenv="PATH=$PATH" \
    --setenv="NEXCV_COLAB_SESSION=${NEXCV_COLAB_SESSION:-nexcv-fit-cli}" \
    --setenv="NEXCV_COLAB_RUN_NAME=${NEXCV_COLAB_RUN_NAME:-fit-balanced-01}" \
    --setenv="NEXCV_COLAB_STEPS=${NEXCV_COLAB_STEPS:-200}" \
    --setenv="NEXCV_COLAB_CHECKPOINT_KEEP=${NEXCV_COLAB_CHECKPOINT_KEEP:-2}" \
    --setenv="NEXCV_COLAB_PREFLIGHT_DONE=${NEXCV_COLAB_PREFLIGHT_DONE:-0}" \
    --setenv="NEXCV_COLAB_EXPECTED_STEP=${NEXCV_COLAB_EXPECTED_STEP:-}" \
    --setenv="NEXCV_COLAB_ADAPTER=${NEXCV_COLAB_ADAPTER:-$root/adapters/step-400/adapter-step-400.zip}" \
    "$root/run-colab-background.sh" _worker "$job_dir" "$thread_id"
printf 'Job nền: %s\nLog: %s/job.log\n' "$unit" "$job_dir"
