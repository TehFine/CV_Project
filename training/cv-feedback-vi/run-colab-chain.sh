#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "$0")" && pwd)
output="$root/outputs/colab-cli"

if [[ ${1:-} == _worker ]]; then
    chain_dir=$2
    thread_id=$3
    current=$4
    target=$5
    exec >> "$chain_dir/chain.log" 2>&1
    exec 9>"$output/$NEXCV_COLAB_SESSION.chain.lock"
    if ! flock -n 9; then
        printf 'Runtime %s đã có chuỗi huấn luyện đang chạy.\n' "$NEXCV_COLAB_SESSION"
        exit 1
    fi

    notify() {
        if ! codex queue --thread "$thread_id" --resume --message "$1" > "$job_dir/notification.log" 2>&1; then
            printf 'Không gửi được thông báo. Chi tiết tại %s/notification.log\n' "$job_dir"
        fi
    }

    while (( current < target )); do
        end=$((current + 200))
        if (( end > target )); then end=$target; fi
        job_dir=$(mktemp -d "$output/run-XXXXXX")
        printf '%s %s %s\n' "$current" "$end" "$job_dir" >> "$chain_dir/jobs.tsv"
        printf 'Huấn luyện %s đến %s. Log tại %s/job.log\n' "$current" "$end" "$job_dir"
        job_exit=0
        NEXCV_COLAB_OUTPUT_DIR="$job_dir" NEXCV_COLAB_EXPECTED_STEP="$current" \
            NEXCV_COLAB_STEPS=$((end - current)) NEXCV_COLAB_PREFLIGHT_DONE=1 \
            timeout --kill-after=20s 80m "$root/run-colab.sh" train > "$job_dir/job.log" 2>&1 || job_exit=$?
        if (( job_exit == 0 )); then
            jq -e --argjson step "$end" \
                '.global_step == $step and any(.log_history[]; .step == $step and has("eval_macro_f1"))' \
                "$job_dir/trainer_state.json" > /dev/null 2>> "$job_dir/job.log" || job_exit=$?
        fi
        printf '%s\n' "$job_exit" > "$job_dir/exit-code"

        if (( job_exit != 0 )); then
            notify "Chuỗi Colab tới bước $target đã tạm dừng ở lượt $current → $end (mã lỗi $job_exit). Đọc $job_dir/job.log và xác minh checkpoint mới nhất trong $NEXCV_COLAB_RUN_NAME trên Drive. Nếu runtime đã hoạt động lại và lượt cũ đã dừng, tiếp tục từ checkpoint đầy đủ mới nhất tới đúng bước $target, giữ NEXCV_COLAB_CHECKPOINT_KEEP=$NEXCV_COLAB_CHECKPOINT_KEEP. Nếu Colab cần xác nhận quyền Drive, báo để người dùng cấp quyền."
            exit "$job_exit"
        fi

        current=$end
        printf 'Đã xác minh checkpoint %s.\n' "$current"
        if (( current < target )); then
            status="Worker sẽ tự mở lượt sau đến mục tiêu $target. Không cần khởi động job riêng."
        else
            status="Đã đạt mục tiêu $target và chuỗi đã kết thúc."
        fi
        notify "Đã hoàn tất checkpoint $current. Đọc $job_dir/trainer_state.json và tóm tắt macro-F1, accuracy và recall B/C. ZIP và notebook kết quả ở $job_dir. $status"
    done
    printf '%s\n' "$current" > "$chain_dir/completed-step"
    exit 0
fi

start=${1:-}
target=${2:-}
thread_id=${CODEX_THREAD_ID:-}
run_name=${NEXCV_COLAB_RUN_NAME:-}
session=${NEXCV_COLAB_SESSION:-nexcv-fit-cli}
if [[ ! "$start" =~ ^[1-9][0-9]{0,5}$ || ! "$target" =~ ^[1-9][0-9]{0,5}$ ||
      ! "$thread_id" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ||
      ! "$run_name" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ || ! "$session" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] ||
   (( target <= start || start % 50 != 0 || target % 50 != 0 )); then
    printf 'Dùng NEXCV_COLAB_RUN_NAME=<tên trên Drive> bash %s <bước đầu> <bước đích>. Hai mốc chia hết cho 50.\n' "$0" >&2
    exit 2
fi

mkdir -p -- "$output"
keep=${NEXCV_COLAB_CHECKPOINT_KEEP:-$(((target - start) / 50 + 1))}
if [[ ! "$keep" =~ ^[1-9][0-9]*$ ]]; then
    printf 'NEXCV_COLAB_CHECKPOINT_KEEP phải là số nguyên dương.\n' >&2
    exit 2
fi
chain_dir=$(mktemp -d "$output/chain-XXXXXX")
unit="nexcv-colab-$(basename -- "$chain_dir")"
systemd-run --user --collect --property=Type=exec --unit="$unit" \
    --working-directory="$root" \
    --setenv="PATH=$PATH" \
    --setenv="NEXCV_COLAB_SESSION=$session" \
    --setenv="NEXCV_COLAB_RUN_NAME=$run_name" \
    --setenv="NEXCV_COLAB_CHECKPOINT_KEEP=$keep" \
    bash "$root/run-colab-chain.sh" _worker "$chain_dir" "$thread_id" "$start" "$target"
printf 'Chuỗi Colab %s\nLog %s/chain.log\n' "$unit" "$chain_dir"
