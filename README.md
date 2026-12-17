# NexCV — Hệ thống thông minh hỗ trợ đánh giá CV

**Bài toán môn Hệ thống thông minh** là suy ra cấp độ kinh nghiệm, đánh giá hồ sơ theo nghề và giải thích kết quả từ văn bản CV cùng mô tả công việc (JD) nếu có. Bộ chấm v2 chạy trực tiếp bằng NestJS, không cần LLM, khóa API, Python hay GPU.

**[Đọc cơ sở lý thuyết, công thức, bài báo gốc dạng PDF và thí nghiệm kiểm chứng](docs/he-thong-thong-minh.md)**

| Câu hỏi hệ thống giải quyết | Thuật toán hoặc tri thức được sử dụng |
| --- | --- |
| Tài liệu có đặc trưng của CV không? | Biến thể Naive Bayes với đặc trưng nhị phân và kiểm tra nội dung theo luật |
| Ứng viên chưa ghi cấp bậc thì suy ra thế nào? | Hệ chuyên gia với 12 luật có thứ tự ưu tiên, suy diễn tiến một lượt |
| Kỹ năng và kinh nghiệm được biểu diễn ra sao? | Từ điển theo nghề, bí danh, biểu thức chính quy và hợp khoảng thời gian |
| Khi chưa chọn tin, hồ sơ giống mẫu nào? | Độ tương đồng Jaccard và hồi quy k‑NN có trọng số trên tối đa 3 mẫu cùng nghề |
| Khi có JD, CV đáp ứng yêu cầu nào? | TF‑IDF, cosine, độ phủ từ và độ phủ yêu cầu có trọng số |
| Vì sao hai nghề cho điểm khác nhau? | Tổng có trọng số theo nghề, chuẩn hóa lại khi thiếu tiêu chí |

**Ví dụ suy luận.** Với cùng ba năm kinh nghiệm và dấu hiệu microservices, hệ thống suy ra Middle. Khi hồ sơ đề cập thêm system design, luật Senior ưu tiên 80 được chọn trước luật Middle ưu tiên 65. Cả hai hồ sơ thử nghiệm đều không ghi cấp bậc. [Chạy lại 12 tình huống và kiểm tra từng thành phần điểm](evaluation/README.md).

Ứng dụng gồm [frontend React và Vite](frontend), [backend NestJS và MongoDB](backend). Ứng viên có thể tạo CV, xuất PDF, xem nhận xét và nộp đơn. Nhà tuyển dụng có thể đối chiếu hồ sơ với tin tuyển dụng. Quản trị viên quản lý lịch sử, báo cáo và cấu hình.

## Chạy thử trên Linux

Dùng Node.js từ 22.13, npm, Bash, curl và setsid. Cài Antiword để đọc file Word định dạng cũ `.doc`. PDF có lớp văn bản và DOCX dùng các thư viện đi kèm backend. PDF chỉ có ảnh cần OCR trước khi tải lên.

Từ thư mục gốc của dự án, cài các gói Node.js, bao gồm cả devDependencies.

```bash
(cd backend && npm ci)
(cd frontend && npm ci)
```

Lần đầu chạy, `mongodb-memory-server` cần tải bản MongoDB phù hợp với máy. Nếu đã có binary, đặt `MONGOMS_SYSTEM_BINARY` bằng đường dẫn tuyệt đối tới `mongod`. Tùy chọn `MONGOMS_RUNTIME_DOWNLOAD=false` ngăn tải thêm khi khởi động.

Để trình bày đúng phạm vi môn học, chạy lệnh sau từ thư mục gốc. Cờ tắt dịch vụ Python loại cả ba mô hình học sâu khỏi luồng chấm. Cờ v2 chọn công thức được phân tích trong báo cáo.

```bash
AI_SIDECAR_ENABLED=false SCORING_VERSION=v2 ./start-all.sh
```

Để kiểm chứng thuật toán chỉ với các gói backend đã cài, chạy hai lệnh sau. Các phép thử này không cần mở giao diện hay khởi động MongoDB.

```bash
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local.ts
bash evaluation/run.sh --local
```

Khi chạy ứng dụng, mở [giao diện](http://127.0.0.1:5173) và kiểm tra [API nội bộ](http://127.0.0.1:3000/api). Script in thư mục nhật ký riêng cho mỗi lần chạy. Nhấn Ctrl+C để dừng các tiến trình do script tạo.

**Demo dùng MongoDB tạm.** Mỗi lần chạy tạo dữ liệu mẫu mới, tự sinh JWT secret nếu chưa cấp và tắt SMTP. Dữ liệu demo mất khi dừng. Script chỉ sử dụng cơ sở dữ liệu tạm của nó cho bước seed. Các tài khoản bên dưới chỉ dành cho demo trên máy cá nhân.

| Vai trò | Email | Mật khẩu |
| --- | --- | --- |
| Ứng viên | demo@nexcv.vn | demo123 |
| Nhà tuyển dụng | employer_demo@nexcv.vn | demo123 |
| Quản trị viên | admin@nexcv.vn | admin123 |

Để chấm theo JD, đăng nhập bằng tài khoản ứng viên, mở tin **Node.js Backend Developer**, chọn **Xem mức độ phù hợp** và tải [CV mẫu](backend/test/fixtures/resume.pdf) lên. Nhà tuyển dụng có thể mở danh sách ứng viên của tin rồi chọn **Chấm điểm CV bằng AI**. Trên dữ liệu demo, hồ sơ này đạt **68/100** khi đối chiếu tin đầy đủ và **70/100** khi chấm chung. Các điểm này dùng để kiểm tra công thức.

Có thể đổi cổng khi máy đang chạy dịch vụ khác.

```bash
AI_SIDECAR_ENABLED=false PORT=3100 NEXCV_WEB_PORT=5174 NEXCV_MONGO_PORT=27019 ./start-all.sh
```

## Mở rộng tùy chọn ngoài phạm vi kiểm chứng

Nếu chạy `./start-all.sh` với cấu hình mặc định, script sẽ thử khởi động [dịch vụ Python](ai-sidecar/README.md). MiniLM và BERT có thể bổ sung điểm ngữ nghĩa và kỹ năng. Qwen2.5-1.5B-Instruct cùng [adapter LoRA bước 1.850](ai-sidecar/checkpoints/fit-1850/adapter-step-1850.zip) trả nhãn phù hợp riêng. Đặt riêng `AI_FIT_ENABLED=false` vẫn cho phép hai mô hình còn lại chạy.

Phần mở rộng cần tải mô hình nền theo [hướng dẫn cài đặt](ai-sidecar/README.md). Có thể kiểm tra [trạng thái dịch vụ](http://127.0.0.1:8001/health), [kết quả phân loại CV–JD](evaluation/fit/README.md) và [mã huấn luyện](training/cv-feedback-vi/README.md) riêng.

## Chạy với dữ liệu lưu lâu dài

1. Chuẩn bị MongoDB riêng. Sao chép [backend/.env.example](backend/.env.example) thành `backend/.env` nếu chưa có. Đặt `MONGODB_URI`, `JWT_SECRET` riêng, `CORS_ORIGIN` và `FRONTEND_URL`. Có thể tạo secret bằng `openssl rand -base64 32`. Chỉ cấu hình SMTP khi cần gửi email.
2. Sao chép [frontend/.env.example](frontend/.env.example) thành `frontend/.env` nếu chưa có. `VITE_API_URL` phải kết thúc bằng `/api`. `VITE_SOCKET_URL` chỉ gồm địa chỉ và cổng. Giữ `VITE_USE_MOCK=false`.
3. Chạy mỗi lệnh dưới đây trong một terminal riêng, bắt đầu tại thư mục gốc.

```bash
(cd backend && AI_SIDECAR_ENABLED=false npm run start:dev)
(cd frontend && npm run dev)
```

Nếu dùng phần mở rộng, khởi động `bash ai-sidecar/start.sh` riêng và đặt `AI_SIDECAR_ENABLED=true` cho backend. **Không chạy `npm run seed` trên cơ sở dữ liệu cần giữ.** Script seed cũ có bước xóa dữ liệu tin tuyển dụng, đơn ứng tuyển và điểm CV.

## Dùng systemd cho demo có dịch vụ Python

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

**Chế độ môn học** trả điểm CV từ 0 đến 100, hạng A–D, cấp độ suy ra, căn cứ và nhận xét tiếng Việt theo luật. Mỗi kết quả chấm có thể kiểm tra qua `scoringMetadata`. Khi tắt dịch vụ Python, `weights.base` bằng 1, hai trọng số bổ sung bằng 0 và không có nhãn `fit`.

**Chế độ mở rộng** có thể trả thêm `scoringMetadata.fit` ở mức A (Không phù hợp), B (Có tiềm năng phù hợp) hoặc C (Phù hợp). Nhãn này độc lập với điểm và hạng A–D của CV.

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

- Khi có mô tả công việc (JD), mục từ khóa kết hợp 60% độ phủ yêu cầu và thẻ kỹ năng với 40% điểm kết hợp cosine TF‑IDF và độ phủ từ của JD. Dịch vụ BM25 tính cả `coverageScore` và `bm25Score`. Chỉ `coverageScore` đi vào công thức. Nếu chỉ một phép đo dùng được, phép đo đó chiếm toàn bộ mục.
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
bash evaluation/run.sh --local
```

Bộ test tài liệu cần Antiword. Test tích hợp dùng MongoDB tạm riêng, tài khoản giả lập và model mô phỏng. Jest dùng VM modules để nạp PDF.js. Riêng phần mở rộng có thể chạy `(cd ai-sidecar && .venv/bin/python -m unittest discover -s tests)` sau khi cài [các gói kiểm thử Python](ai-sidecar/requirements-test.txt).

`test:scoring` chạy lại riêng các test của bộ chấm và kiểm tra độ bao phủ theo [cấu hình Jest](backend/test/jest-scoring.json). Ngưỡng tối thiểu là 80% dòng, riêng phần tính điểm cần đạt cả 80% nhánh. `check:bundle` dựng bản production và kiểm tra tổng JavaScript tải tĩnh từ trang vào, với giới hạn 500 kB trước nén và 200 kB sau gzip. Thư viện tạo PDF chỉ tải khi xuất file.

Xem [quy trình đánh giá trên 40 CV](evaluation/README.md) để tái hiện kết quả cục bộ hoặc đo riêng ảnh hưởng của phần mở rộng. Dữ liệu giả lập chỉ giúp phát hiện hồi quy. Khi xem xét hồ sơ thật, hãy đối chiếu với nội dung CV và yêu cầu cụ thể của công việc.
