# NexCV

NexCV giúp ứng viên tạo CV, xuất PDF, so sánh hồ sơ với tin tuyển dụng và nộp đơn. Nhà tuyển dụng xem bản CV đã nhận, chấm mức phù hợp và theo dõi trạng thái ứng tuyển. Quản trị viên xem lịch sử chấm, báo cáo và cấu hình hệ thống.

Ứng dụng gồm [frontend React và Vite](frontend), [API NestJS và MongoDB](backend), cùng [dịch vụ Python tùy chọn](ai-sidecar/README.md). NestJS tự chấm được CV khi không có dịch vụ Python. Luồng chấm này chạy cục bộ, không cần khóa Gemini hay bước fine-tune trên Colab.

Khi đối chiếu CV với tin tuyển dụng, NexCV dùng **Qwen2.5-1.5B-Instruct và adapter LoRA ở bước 1.850** để dự đoán mức độ phù hợp. Xem [kết quả, phương pháp và ảnh demo](evaluation/fit/README.md) hoặc [mã huấn luyện](training/cv-feedback-vi/README.md).

## Chạy thử trên Linux

Dùng Node.js từ 22.13, npm, Bash, curl và setsid. Cài Antiword để đọc file Word định dạng cũ `.doc`. PDF có lớp văn bản và DOCX dùng các thư viện đi kèm backend. PDF chỉ có ảnh cần OCR trước khi tải lên.

Từ thư mục gốc của dự án, cài các gói Node.js, bao gồm cả devDependencies.

```bash
(cd backend && npm ci)
(cd frontend && npm ci)
```

Lần đầu chạy, `mongodb-memory-server` cần tải bản MongoDB phù hợp với máy. Nếu đã có binary, đặt `MONGOMS_SYSTEM_BINARY` bằng đường dẫn tuyệt đối tới `mongod`. Tùy chọn `MONGOMS_RUNTIME_DOWNLOAD=false` ngăn tải thêm khi khởi động.

Để dùng Qwen, MiniLM và BERT, làm theo [hướng dẫn cài đặt và xác minh ngoại tuyến](ai-sidecar/README.md) trước khi chạy demo. Repo chứa [adapter 1.850](ai-sidecar/checkpoints/fit-1850/adapter-step-1850.zip). Script cài đặt tải model nền Qwen khoảng 3 GB một lần. Nếu chỉ cần bộ chấm NestJS, dùng `AI_SIDECAR_ENABLED=false ./start-all.sh`.

```bash
./start-all.sh
```

Mở [giao diện](http://127.0.0.1:5173). Kiểm tra [API](http://127.0.0.1:3000/api) và [trạng thái các model](http://127.0.0.1:8001/health) nếu đã bật dịch vụ Python. Script in thư mục nhật ký riêng cho mỗi lần chạy. Nhấn Ctrl+C để dừng các tiến trình do script tạo.

**Demo dùng MongoDB tạm.** Mỗi lần chạy tạo dữ liệu mẫu mới, tự sinh JWT secret nếu chưa cấp và tắt SMTP. Dữ liệu demo mất khi dừng. Script chỉ sử dụng cơ sở dữ liệu tạm của nó cho bước seed. Các tài khoản bên dưới chỉ dành cho demo trên máy cá nhân.

| Vai trò | Email | Mật khẩu |
| --- | --- | --- |
| Ứng viên | demo@nexcv.vn | demo123 |
| Nhà tuyển dụng | employer_demo@nexcv.vn | demo123 |
| Quản trị viên | admin@nexcv.vn | admin123 |

Để xem dự đoán, đăng nhập bằng tài khoản ứng viên, mở tin **Node.js Backend Developer**, chọn **Xem mức độ phù hợp** và tải [CV mẫu](backend/test/fixtures/resume.pdf) lên. Nhà tuyển dụng có thể mở danh sách ứng viên của tin rồi chọn **Chấm điểm CV bằng AI**. Lượt đầu cần thêm thời gian để nạp Qwen. Chấm tổng quát khi chưa chọn tin chỉ chạy bộ chấm CV.

Có thể đổi cổng khi máy đang chạy dịch vụ khác.

```bash
PORT=3100 NEXCV_WEB_PORT=5174 AI_SIDECAR_PORT=8101 NEXCV_MONGO_PORT=27019 ./start-all.sh
```

## Chạy với dữ liệu lưu lâu dài

1. Chuẩn bị MongoDB riêng. Sao chép [backend/.env.example](backend/.env.example) thành `backend/.env` nếu chưa có. Đặt `MONGODB_URI`, `JWT_SECRET` riêng, `CORS_ORIGIN` và `FRONTEND_URL`. Có thể tạo secret bằng `openssl rand -base64 32`. Chỉ cấu hình SMTP khi cần gửi email.
2. Sao chép [frontend/.env.example](frontend/.env.example) thành `frontend/.env` nếu chưa có. `VITE_API_URL` phải kết thúc bằng `/api`. `VITE_SOCKET_URL` chỉ gồm địa chỉ và cổng. Giữ `VITE_USE_MOCK=false`.
3. Chạy mỗi lệnh dưới đây trong một terminal riêng, bắt đầu tại thư mục gốc.

```bash
bash ai-sidecar/start.sh
(cd backend && npm run start:dev)
(cd frontend && npm run dev)
```

Có thể bỏ lệnh đầu khi `AI_SIDECAR_ENABLED=false` trong backend. **Không chạy `npm run seed` trên cơ sở dữ liệu cần giữ.** Script seed cũ có bước xóa dữ liệu tin tuyển dụng, đơn ứng tuyển và điểm CV.

## Dùng systemd cho demo cục bộ

Ba [user unit](deploy/systemd) chạy cùng ứng dụng demo với MongoDB tạm. Dừng `start-all.sh` trước khi dùng các cổng mặc định. Kiểm tra `WorkingDirectory` nếu thư mục dự án khác `~/Projects/CV_Project` và kiểm tra đường dẫn Node.js, npm nếu dùng trình quản lý phiên bản. Dịch vụ Python ưu tiên `ai-sidecar/.venv/bin/python`.

```bash
systemd-analyze --user verify deploy/systemd/*.service
mkdir -p ~/.config/systemd/user
cp -i deploy/systemd/nexcv-*.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user start nexcv-sidecar nexcv-backend nexcv-frontend
systemctl --user status nexcv-sidecar nexcv-backend nexcv-frontend
journalctl --user -u nexcv-backend -u nexcv-frontend -u nexcv-sidecar -f
```

Dùng `systemctl --user stop nexcv-frontend nexcv-backend nexcv-sidecar` để dừng. Các lệnh trên chỉ khởi động dịch vụ cho phiên hiện tại. Có thể dùng `enable` nếu muốn tự khởi động khi đăng nhập. Mỗi lần khởi động lại `nexcv-backend` đều tạo bộ dữ liệu demo mới.

## Cách chấm CV

Hai kết quả phục vụ hai câu hỏi khác nhau.

- **Mức độ phù hợp với công việc** là một trong ba nhãn mà checkpoint 1.850 dự đoán từ CV và nội dung tin. API trả kết quả tại `scoringMetadata.fit`. Nhãn A là *Không phù hợp*, B là *Có tiềm năng phù hợp*, C là *Phù hợp*. Giao diện hiển thị tên tiếng Việt để tránh nhầm với hạng điểm A–D.
- **Điểm CV, hạng và nhận xét** đến từ bộ chấm bên dưới. Nhãn của Qwen không tham gia phép tính điểm. Nếu Qwen bận hoặc thiếu trọng số, giao diện báo chưa có dự đoán và giữ các kết quả còn lại. Hệ thống chỉ dùng lại bản phân tích đầy đủ cho cùng CV, tin và phiên bản model.

Backend kiểm tra kích thước, phần mở rộng và nội dung file. Giới hạn mặc định là 10 MB. Quản trị viên có thể đặt từ 1 đến 15 MB. Mức 15 MB chừa chỗ cho thông tin và điểm số trong cùng bản ghi MongoDB. Nếu cấu hình cũ cao hơn, hệ thống áp dụng 15 MB khi đọc. Các màn hình tải CV lấy giới hạn và định dạng từ `GET /api/cv-scoring/upload-policy` sau khi đăng nhập.

PDF dùng PDF.js, DOCX dùng Mammoth, DOC dùng Antiword. File không đọc được hoặc không đạt kiểm tra nội dung CV sẽ không tạo bản ghi điểm.

Phiên bản mặc định `SCORING_VERSION=v2` nhận diện nghề, chuẩn hóa từng tiêu chí về 0–100 rồi dùng [bảng trọng số theo nghề](backend/src/ai-engine/scoring/scoring-weights.ts). Kỹ năng viết khác nhau như Node.js và NodeJS được tính một lần. Các tiêu chí trình bày dựa trên văn bản trích xuất, không đánh giá trực tiếp hình ảnh hay layout trang.

| Nghề | Kỹ năng | Kinh nghiệm | Học vấn | Trình bày | Từ khóa |
| --- | ---: | ---: | ---: | ---: | ---: |
| Backend | 38% | 32% | 15% | 7% | 8% |
| Frontend | 36% | 30% | 14% | 10% | 10% |
| Fullstack | 35% | 32% | 13% | 10% | 10% |
| Data | 32% | 28% | 25% | 7% | 8% |
| DevOps | 40% | 32% | 12% | 8% | 8% |
| Mobile | 37% | 30% | 15% | 10% | 8% |
| Kiểm thử | 35% | 30% | 15% | 10% | 10% |
| An toàn thông tin | 40% | 30% | 15% | 7% | 8% |
| Mặc định | 35% | 30% | 15% | 10% | 10% |

- Khi có mô tả công việc (JD), mục từ khóa kết hợp 60% độ phủ của bộ BM25 và 40% điểm TF-IDF. Nếu chỉ một phép đo dùng được, phép đo đó chiếm toàn bộ mục.
- Mốc thời gian làm việc có thể dùng năm, tháng/năm hoặc tên tháng tiếng Việt và tiếng Anh. Bộ chấm gộp các khoảng trùng nhau theo tháng và lấy số năm tròn. Hệ thống dựa vào tiêu đề để tách mục kinh nghiệm khỏi học vấn, nên kết quả có thể thiếu chính xác khi file mất tiêu đề hoặc xuống dòng.
- Khi thiếu tín hiệu từ khóa, hệ thống bỏ mục này và chia lại các trọng số còn lại theo tỷ lệ. Chỉ nhập chức danh chưa tạo thành JD. Khi không có JD và KNN có mẫu gần, điểm cơ sở gồm 80% điểm theo nghề và 20% ước lượng KNN.
- Dịch vụ Python cung cấp hai tín hiệu bổ sung. Khi thiếu tín hiệu, trọng số tương ứng trở về điểm cơ sở theo bảng dưới. Điểm 0 hợp lệ vẫn tham gia phép tính.

| Tín hiệu dùng được | Điểm cơ sở | Ngữ nghĩa | Khớp kỹ năng |
| --- | ---: | ---: | ---: |
| Cả hai | 70% | 15% | 15% |
| Chỉ ngữ nghĩa | 80% | 20% | 0% |
| Chỉ kỹ năng | 85% | 0% | 15% |
| Không có | 100% | 0% | 0% |

Điểm cuối được làm tròn trước khi xếp hạng và tạo nhận xét. Hạng A từ 80, B từ 65, C từ 50 và D dưới 50. `overall` dùng thang 0–100. API chấm cho nhà tuyển dụng vẫn trả thêm `score` theo thang 1–10 để tương thích. Với bản ghi cũ thiếu cả `overall` và `analysis.overall`, giá trị `score` từ 0 đến 10 được hiểu theo thang 10 khi đọc. Hạng đã lưu được giữ nguyên.

Điểm mới lưu phiên bản, trọng số, trạng thái model và SHA-256 của file cùng nội dung tin tuyển dụng. Chỉ dùng lại kết quả thành công khi khớp người dùng, loại chấm, công việc, nội dung file, JD, vị trí và phiên bản. Đổi tên file vẫn có thể dùng lại kết quả. Đổi nội dung tin hoặc CV sẽ tạo lượt mới. Bản ghi cũ thiếu khóa đối chiếu và kết quả dự phòng vẫn xem được, không dùng để thay cho lượt chấm mới. Đơn ứng tuyển giữ bản sao CV đã nộp ngay cả khi ứng viên xóa kết quả cá nhân.

Khi nhà tuyển dụng chấm bằng một file khác, trang hồ sơ ghi rõ nguồn file và cho phép mở riêng hai bản. Ứng viên vẫn xem được CV đã nộp. Quyền xem bản tải lên riêng và kết quả chấm của nhà tuyển dụng giới hạn ở nhà tuyển dụng phụ trách tin và quản trị viên.

Trong cùng một tiến trình NestJS, các yêu cầu trùng nhau gửi đồng thời dùng chung một lần phân tích. Trả lại kết quả đã có không tốn thêm lượt chấm trong ngày. Các lượt mới của cùng một ứng viên được xử lý lần lượt để kiểm tra hạn mức. Khi triển khai nhiều tiến trình, các yêu cầu đồng thời gửi đến hai tiến trình khác nhau vẫn có thể tạo bản ghi trùng hoặc vượt hạn mức.

| Biến backend | Mặc định | Công dụng |
| --- | --- | --- |
| `SCORING_VERSION` | `v2` | Đặt `v1` và khởi động lại backend để dùng lại công thức tổng hợp cũ. Bộ đọc file, nhận diện kỹ năng và xử lý lỗi vẫn dùng chung. |
| `AI_SIDECAR_ENABLED` | `true` | Đặt `false` để chỉ dùng NestJS. |
| `AI_SIDECAR_URL` | `http://127.0.0.1:8001` | Điểm kết nối dịch vụ Python. Chỉ đặt địa chỉ tin cậy vì NestJS gửi văn bản CV và JD tới đây. |
| `AI_SIDECAR_TIMEOUT_MS` | `15000` | Thời gian chờ MiniLM và BERT, tính bằng mili giây. |
| `AI_FIT_ENABLED` | `true` | Đặt `false` để tắt riêng phân loại CV–JD. |
| `AI_FIT_TIMEOUT_MS` | `120000` | Thời gian chờ Qwen, tính bằng mili giây. Hai yêu cầu chạy song song. |

## Kiểm thử và đánh giá

```bash
(cd backend && npm run build && npm test -- --runInBand)
(cd backend && npm run test:e2e -- --runInBand)
(cd backend && npm run lint:scoring && npm run test:scoring)
(cd frontend && npm test && npm run lint && npm run check:bundle)
(cd ai-sidecar && .venv/bin/python -m unittest discover -s tests)
bash evaluation/run.sh --local
```

Bộ test tài liệu cần Antiword. Test tích hợp dùng MongoDB tạm riêng, tài khoản giả lập và model mô phỏng. Jest dùng VM modules để nạp PDF.js. Bộ Python cần [các gói kiểm thử](ai-sidecar/requirements-test.txt).

`test:scoring` chạy lại riêng các test của bộ chấm và kiểm tra độ bao phủ theo [cấu hình Jest](backend/test/jest-scoring.json). Ngưỡng tối thiểu là 80% dòng, riêng phần tính điểm cần đạt cả 80% nhánh. `check:bundle` dựng bản production và kiểm tra tổng JavaScript tải tĩnh từ trang vào, với giới hạn 500 kB trước nén và 200 kB sau gzip. Thư viện tạo PDF chỉ tải khi xuất file.

Xem [bộ đánh giá 40 CV và báo cáo](evaluation/README.md) để chạy so sánh bằng hai model thật. Dữ liệu giả lập chỉ giúp phát hiện hồi quy. Khi xem xét hồ sơ thật, hãy đối chiếu với nội dung CV và yêu cầu cụ thể của công việc.
