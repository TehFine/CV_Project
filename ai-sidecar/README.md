# Dịch vụ phân tích CV trên CPU

NestJS gọi FastAPI qua HTTP trên máy cục bộ. MiniLM so sánh ngữ nghĩa, BERT nhận diện kỹ năng. NestJS quyết định trọng số và điểm cuối. Có thể chạy toàn bộ ứng dụng chỉ với NestJS và frontend khi đặt `AI_SIDECAR_ENABLED=false`.

## Cài lần đầu

Các lệnh sau chạy từ thư mục `ai-sidecar`. Bộ phụ thuộc đã được kiểm tra với Python 3.11 trên Linux. Gói Torch cho CPU giúp tránh tải các thư viện GPU.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/bin/python -m pip install -r requirements-test.txt
.venv/bin/python scripts/verify_models.py
```

Nếu chỉ chạy dịch vụ, có thể dùng `requirements.txt` thay cho `requirements-test.txt`. Nếu máy chưa có model, tải một lần khi có mạng rồi xác minh lại.

```bash
.venv/bin/python scripts/download_models.py
.venv/bin/python scripts/verify_models.py
```

Kết quả mong đợi là `MiniLM=success BERT=success`. Lệnh xác minh chạy cả tokenizer và suy luận ngoại tuyến, trả mã thoát khác 0 nếu một trong hai bước chấm không hoạt động. Danh sách model và mã phiên bản nằm trong [model_sources.py](model_sources.py).

| Model | Tác vụ |
| --- | --- |
| `sentence-transformers/all-MiniLM-L6-v2` | Độ tương đồng giữa các đoạn CV và JD |
| `yashpwr/resume-ner-bert-v2` | Trích xuất thực thể kỹ năng từ CV |

Thư mục mặc định `models_cache/` chiếm khoảng 500 MB và được Git bỏ qua. Bản clone mới cần tải model hoặc sao chép toàn bộ cache có giữ liên kết tượng trưng. Khi nâng cấp từ bản đã theo dõi cache bằng Git trên máy khác, sao lưu thư mục này ra ngoài repo trước khi cập nhật. Có thể đặt `NEXCV_MODEL_CACHE` thành đường dẫn tuyệt đối và dùng cùng giá trị cho cả ba lệnh tải, kiểm tra và chạy dịch vụ. Việc ngừng theo dõi cache không thay đổi lịch sử Git trước đó.

## Chạy và chẩn đoán

```bash
./start.sh
```

Script ưu tiên `NEXCV_PYTHON`, sau đó là `.venv/bin/python`, cuối cùng là `python3`. Mặc định dịch vụ lắng nghe trên `127.0.0.1:8001`, sử dụng một tiến trình và hai luồng OpenMP. Dùng `AI_SIDECAR_PORT` để đổi cổng và `OMP_NUM_THREADS` để điều chỉnh số luồng. Cập nhật `AI_SIDECAR_URL` trong backend khi đổi địa chỉ. Chỉ script tải model cần kết nối Hugging Face.

Từ terminal thứ hai, kiểm tra trạng thái và thử một CV giả lập.

```bash
curl -fsS http://127.0.0.1:8001/health
curl -fsS http://127.0.0.1:8001/analyze \
  -H 'Content-Type: application/json' \
  --data '{"cv_text":"Backend Developer. Built Python services for inventory, billing and delivery. Skills include Docker.","jd_text":"Build services with Python, Redis and Docker.","target_role":"backend","required_skills":["python","docker","redis"]}'
```

`GET /health` trả `ok` khi cả hai model đã nạp, `degraded` nếu thiếu model. Hai trường `embedding_model` và `ner_model` cho biết model nào đã nạp. Trạng thái này không thay thế việc kiểm tra suy luận.

`POST /analyze` cần `cv_text` có ít nhất 50 ký tự. Có thể truyền thêm `jd_text`, `target_role`, `required_skills`, `skill_aliases` và `include_ner`. Khi thiếu danh sách yêu cầu, dịch vụ dùng bộ kỹ năng tham khảo theo nghề nếu có. Kết quả trích xuất kết hợp thực thể NER và đối chiếu tên kỹ năng, bí danh trong văn bản.

- `semantic_status` và `ner_status` độc lập. `success` có điểm hợp lệ, `skipped` là bước được bỏ qua hoặc thiếu tiêu chí đối chiếu, `unavailable` là model chưa nạp, `error` là lỗi khi xử lý.
- `semantic_score_100` và `skill_match_score` thuộc khoảng 0–100 hoặc `null`. Chỉ tín hiệu thành công mới được tính. Xem [quy tắc tổng hợp](../README.md#cách-chấm-cv).
- `processing` chứa số đoạn CV, JD và NER, thời gian xử lý tính bằng mili giây và cờ `truncated`. Hai danh sách `extracted_skills` và `top_missing_skills` hỗ trợ giải thích điểm.
- Mỗi lượt suy luận chạy trong thread pool với khóa tuần tự để giới hạn CPU. Endpoint sức khỏe vẫn nhận được yêu cầu trong lúc model xử lý.

## Văn bản dài

Trong ngân sách 20.000 ký tự CV và 10.000 ký tự JD, hệ thống chia toàn bộ văn bản theo tokenizer riêng của mỗi model. Khi vượt giới hạn, hệ thống phân bổ dung lượng cho các phần, giữ đầu và cuối của phần dài, rồi đánh dấu `truncated=true`. Một số thông tin có thể bị bỏ qua trong trường hợp này.

Đoạn ngữ nghĩa tối đa 224 token, đoạn NER tối đa 384 token, giới hạn thực tế phụ thuộc tokenizer và token đặc biệt. Các đoạn liền kề có 32 token chung, mỗi batch tối đa bốn đoạn. Với JD, dịch vụ lấy độ tương đồng tốt nhất trong CV cho từng đoạn JD rồi tính trung bình theo số token mới. Khi không có JD, dịch vụ so sánh với một đoạn tham chiếu chung về hồ sơ nghề nghiệp. Điểm này không biểu thị mức phù hợp với một vị trí cụ thể.

```bash
.venv/bin/python -m unittest discover -s tests
.venv/bin/python scripts/verify_models.py --long
```

Lệnh đầu dùng model giả lập. Lệnh thứ hai chạy ngoại tuyến với hai model thật trên CV ngắn, CV dài kèm JD nhiều đoạn và CV vượt giới hạn không kèm JD. Lệnh kiểm tra số đoạn, cờ cắt bớt văn bản, kỹ năng đặt ở cuối CV và kỹ năng còn thiếu. Xem [bộ đánh giá](../evaluation/README.md) để so sánh điểm và độ trễ.
