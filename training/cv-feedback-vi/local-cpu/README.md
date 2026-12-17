# Train tiếp adapter CV–JD trên CPU

Dùng cho `Qwen/Qwen2.5-1.5B-Instruct` và tác vụ `fit`. Adapter chọn A (không phù hợp), B (có tiềm năng phù hợp) hoặc C (phù hợp). Các nhãn này có nghĩa riêng, khác thang hạng A–D trên giao diện NexCV. Muốn sinh nhận xét chi tiết bằng tiếng Việt cần dữ liệu và quy trình cho tác vụ `assessment`.

## Chạy trên máy hiện tại

Môi trường CPU đã cài trong `.venv` cạnh script. Mở terminal tại thư mục gốc `CV_Project`.

```bash
cd training/cv-feedback-vi/local-cpu
./run.sh train --steps 1
```

Lệnh trên train thêm một bước, ghi checkpoint và kết thúc. Chạy tiếp các đợt ngắn khi cần.

```bash
./run.sh train --steps 5
./run.sh eval --limit 8
```

- Lần đầu, chương trình đọc adapter ở `~/Downloads/cv-feedback-vi-adapter(1)`. Có thể truyền `--adapter "/đường/dẫn/thư mục adapter"` nếu đã chuyển file. Cần bản đã giải nén.
- Trọng số Qwen được đọc từ cache có sẵn trong `~/.cache/huggingface/hub`. Script đặt `HF_HUB_OFFLINE=1`. Dữ liệu và model đều ở trên máy. Khi dùng thư mục model riêng, thêm `--base /đường/dẫn` trỏ tới thư mục chứa `config.json` và `model.safetensors`.
- Dữ liệu mặc định là `../data/cv-jd/fit.jsonl`, gồm 6.294 cặp train và 1.693 cặp validation. Người dùng có thể chọn file khác bằng `--data`.
- Kết quả mới ở `../outputs/fit-cpu/checkpoint-000001/`, `checkpoint-000002/` và các mốc tiếp theo. Mỗi mốc có `adapter/`, `settings.json` và `state.pt`, tổng cộng khoảng 37 MiB. Muốn sao lưu để train tiếp, giữ nguyên cả thư mục checkpoint. Nếu chỉ dùng LoRA để suy luận, lấy `adapter/` cùng model nền tương ứng.
- Lần sau script tự chọn checkpoint có số lớn nhất trong `--out`. Ví dụ sau bước 5, `--steps 5` sẽ chạy đến bước 10. Script lưu sau mỗi 5 bước và ở bước cuối của lệnh. Dùng `--save-every 1` khi cần giảm phần tiến độ có thể mất nếu dừng ngang. Các mốc cũ được giữ lại.
- Đổi `--out` khi muốn chạy một thử nghiệm riêng. Để thay đổi dữ liệu, giới hạn token, tốc độ học hoặc số mẫu mỗi bước, chỉ định thư mục đầu ra mới và đường dẫn tới `adapter/` mong muốn. Khi đó optimizer được khởi tạo lại.
- Mặc định dùng 8 luồng CPU với độ ưu tiên thấp. Nếu cần làm việc khác trên máy, thử thêm `--threads 4`. Giữ máy ở trạng thái thức khi chạy lâu. Đóng bớt ứng dụng nặng nếu bộ nhớ khả dụng xuống thấp.

## So sánh trước và sau khi train

Để kiểm tra nhanh, chạy hai lệnh sau với cùng số mẫu. Lệnh đầu đo adapter tải về. Lệnh thứ hai đo checkpoint mới nhất sau khi đã train.

```bash
./run.sh eval --adapter "$HOME/Downloads/cv-feedback-vi-adapter(1)" --limit 8
./run.sh eval --limit 8
```

Dùng `--limit 128` ở cả hai lệnh để so sánh trên 128 cặp cố định theo seed 42 như notebook. Eval chỉ dùng tập validation. Kết quả có accuracy, macro-F1 trên các lớp xuất hiện và ma trận nhầm lẫn, mỗi hàng tương ứng nhãn thật, ba cột là dự đoán A, B, C. Mẫu nhỏ dùng để kiểm tra luồng chạy. Để đánh giá một đợt train, nên so sánh cả ba lớp trên cùng tập lớn hơn. Đợt train cục bộ không tự thực hiện validation.

## Cấu hình và khác biệt với Colab

- Giới hạn 1.536 token, batch 1, tích lũy gradient trên 4 mẫu, learning rate 0,0002 theo `run_config.json`. Dùng prompt, quy tắc rút gọn và mã nhãn của notebook. Loss chỉ tính cho chữ cái trả lời và token kết thúc. [Qwen2 cho phép giới hạn các vị trí cần tính logits](https://huggingface.co/docs/transformers/en/model_doc/qwen2). Ở đây chỉ hai vị trí cuối cần chiếu ra toàn bộ từ vựng.
- Giữ model nền ở BF16 và chuyển từng phép nhân tuyến tính trong các tầng transformer sang FP32. Dùng activation checkpointing để giảm RAM. Chỉ cập nhật 2.179.072 tham số LoRA của 28 tầng, gồm các phép chiếu Q, K, V và O. Rank 8, alpha 16, dropout 0,05.
- Thư mục adapter tải về thiếu trạng thái optimizer, scheduler, RNG và số bước Colab. [PEFT hỗ trợ nạp lại trọng số để tiếp tục train](https://huggingface.co/docs/peft/en/package_reference/peft_model) với `is_trainable=True`. Bước 1 trên máy bắt đầu từ những trọng số đó với AdamW mới. Khác biệt về kiểu số, thứ tự mẫu và cách lưu trọng số nền khiến kết quả có thể khác QLoRA NF4 trên Colab.
- Trong cùng đợt cục bộ, script kiểm tra dấu vân tay SHA-256 của dữ liệu và model, phục hồi optimizer, RNG của PyTorch và vị trí lấy mẫu. Thư mục đầu ra có khóa để tránh hai tiến trình cùng ghi. Chỉ nạp checkpoint do chính bạn tạo.
- Trên dữ liệu hiện tại, giới hạn 1.536 token giữ trung bình khoảng 83% số token của CV và JD trước khi thêm prompt. Với 512 token, con số giảm còn khoảng 26%. Thử cấu hình ngắn trong thư mục riêng nếu chỉ muốn kiểm tra nhanh.

```bash
./run.sh train --steps 1 --max-tokens 512 --accumulation 1 --out ../outputs/thu-cpu
```

## Kết quả đo trên Core i5-13500H

Máy chạy Fedora, RAM hệ thống khoảng 15 GiB, cắm nguồn. Bản thử dùng 8 luồng CPU và adapter tải về. Mỗi hàng dưới đây là một bước cập nhật thật, ghi vào thư mục tạm riêng. Thời gian chỉ tính phần train, chưa gồm nạp model, lưu checkpoint và validation.

| Môi trường | Giới hạn token | Số mẫu | Thời gian | RSS đỉnh của tiến trình |
| --- | ---: | ---: | ---: | ---: |
| PyTorch hệ thống, chạy CPU | 1.536 | 4 | 252,7 giây | 4,89 GiB |
| Môi trường CPU của script | 1.536 | 4 | 254,9 giây | 4,62 GiB |
| Môi trường CPU của script, thử ngắn | 512 | 1 | 27,7 giây | 3,99 GiB |

Ở cấu hình mặc định, bốn mẫu của script dài 1.403, 1.122, 1.497 và 1.499 token. Nếu giữ cùng tốc độ, 5 bước cần khoảng 21 phút, 200 bước khoảng 14 giờ, một lượt qua 6.294 mẫu khoảng 4,6 ngày. Đây là ngoại suy từ các lần đo ngắn. Nhiệt độ, ứng dụng chạy cùng và độ dài từng mẫu có thể thay đổi thời gian. Cảm biến nhiệt độ CPU ghi nhận trung bình khoảng 86°C và có lúc đạt 97°C trong lần đo mặc định.

Đã so sánh hai bước chạy liền với hai bước có dừng và mở lại ở cấu hình thử ngắn. Cả 224 tensor LoRA, trạng thái optimizer và RNG trùng khớp. Các phép thử xác nhận khả năng huấn luyện trên máy. Cần đánh giá trên nhiều mẫu để kết luận về chất lượng phân loại.

## Cài lại môi trường nếu cần

Các lệnh này chạy trong thư mục chứa `run.sh` trên Linux. Bước cài cần kết nối mạng hoặc cache gói có sẵn. Có thể bỏ qua khi môi trường hiện tại vẫn hoạt động.

```bash
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python --torch-backend cpu -r requirements.txt
uv pip check --python .venv/bin/python
.venv/bin/python -m unittest -v test_fit_cpu
```

Nếu đã xóa cache Qwen, tải lại đúng phiên bản model một lần rồi chạy ngoại tuyến. Lệnh này chỉ tải cấu hình và trọng số, còn tokenizer đi kèm adapter.

```bash
.venv/bin/python - <<'PY'
from huggingface_hub import snapshot_download
print(snapshot_download(
    "Qwen/Qwen2.5-1.5B-Instruct",
    revision="989aa7980e4cf806f80c7fef2b1adb7bc71aa306",
    allow_patterns=["config.json", "model.safetensors"],
))
PY
```
