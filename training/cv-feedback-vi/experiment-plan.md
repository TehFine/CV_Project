# Kế hoạch cải thiện phân loại CV–JD

## Mục tiêu

Kiểm tra liệu huấn luyện tiếp adapter LoRA đang dùng với Qwen2.5-1.5B-Instruct có tăng tỷ lệ phân loại đúng A/B/C hay không. Phép thử chỉ dùng model này và dữ liệu CV–JD đã gán nhãn. Bài toán sinh nhận xét tiếng Việt cần tập nhãn riêng.

## Đợt thử từ bước 350 đến 550

- Giữ checkpoint 350 gốc trong `fit-balanced-from150-01`. Nối tiếp từ bản sao đầy đủ trong `fit-balanced-from350-01`, gồm cả trạng thái optimizer và scheduler.
- Chạy thêm 200 bước trên T4, giữ nguyên dữ liệu train, cách lấy mẫu cân bằng A/B/C, learning rate và giới hạn token.
- Đánh giá cùng 128 mẫu validation tại 400, 450, 500 và 550. Ghi accuracy, macro-F1, recall từng nhãn và loss. Giữ đủ năm checkpoint, gồm mốc 350 và bốn mốc mới, để có thể chọn phiên bản tốt hơn ZIP cuối đợt.

| Mốc so sánh | Accuracy | Macro-F1 | Recall A | Recall B | Recall C |
|---|---:|---:|---:|---:|---:|
| Luôn đoán A | 60,2% | 0,250 | 100% | 0% | 0% |
| Checkpoint 350 | 52,3% | 0,499 | 45,5% | 75,9% | 45,5% |

## Cách chọn checkpoint

1. Ưu tiên bản có accuracy và macro-F1 cao hơn bước 350. Xem riêng recall B/C để xác nhận mức tăng vẫn đi kèm khả năng nhận diện hai nhãn này. Vượt mốc luôn đoán A đòi hỏi đúng ít nhất 78 trên 128 mẫu.
2. Nếu vài checkpoint liên tiếp chỉ cải thiện loss hoặc đánh đổi mạnh giữa các nhãn, rà lại các cặp B thường bị nhầm thành A/C. Thống nhất tiêu chí gán nhãn trước khi thử chỉnh cách lấy mẫu hoặc learning rate trong một đợt riêng.
3. Dùng tập kiểm thử có cả CV và JD chưa xuất hiện trong train trước khi kết luận model phù hợp với dữ liệu mới. Tập validation hiện tại có CV riêng nhưng các JD đều đã xuất hiện trong train.

Job chạy nền trên Colab. Khi hoàn tất, script tải ZIP, notebook và `trainer_state.json` về dự án, rồi gửi kết quả để Codex đối chiếu các checkpoint. Mỗi đợt train tiếp cần được khởi động riêng.
