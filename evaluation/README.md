# Đánh giá bộ chấm CV

## Chấm độ phù hợp bằng thuật toán cục bộ v3

[Xem số liệu so sánh với v2 và checkpoint 1.850](local-fit/README.md) hoặc [chạy lại bằng CPU](../training/local-fit/README.md). V3 giữ riêng điểm chất lượng CV và sử dụng nhãn A/B/C để đánh giá độ phù hợp với công việc.

[Báo cáo quy trình 12 bước](../docs/co-che-cham-diem-cv.md) có ví dụ PDF và kết quả thử các cách kết hợp bộ phân loại. Sau khi cài các gói backend, kiểm tra ví dụ ở thư mục gốc bằng lệnh sau.

```bash
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local-v3.ts
```

Kết quả dự kiến là 70 điểm chất lượng ở cả ba lần chấm, 36 điểm phù hợp và nhãn A khi có đủ JD của tin Node.js. Chương trình kiểm tra cả PDF trắng và yêu cầu không có lệnh gọi `fetch`.

## Bằng chứng theo yêu cầu và kiểm chứng v4

[Báo cáo v4](../docs/co-che-cham-diem-cv.md#ket-qua-v4) trình bày cách xử lý PDF, kỹ năng, mốc thời gian và kết quả của từng phép thử. Có thể [tái lập trên CPU](../training/local-fit/README.md#v4) hoặc [chuẩn bị bộ kiểm thử độc lập](local-fit/README.md#du-lieu-doc-lap).

```bash
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local-v4.ts
```

Với cùng CV và tin Node.js, bản đã đóng gói trả 70 điểm chất lượng, 19 điểm phù hợp, nhãn A. Hai yêu cầu bắt buộc cần xác minh là thời gian dùng Node.js và bằng chứng về MongoDB. Lệnh kiểm tra thêm 12 trường hợp tiếng Anh và tiếng Việt cùng 40 ví dụ mô phỏng. [Đầu ra tham chiếu](local-fit/v4-examples.json) ghi số cuộc gọi `fetch` bằng 0.

## Kiểm chứng v2 cho môn Hệ thống thông minh

Đọc [cơ sở lý thuyết và bài báo gốc](../docs/he-thong-thong-minh.md). Hai phép thử dưới đây chỉ cần Node.js và các gói backend. Chạy tại thư mục gốc sau khi cài `npm --prefix backend ci`.

```bash
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local.ts
bash evaluation/run.sh --local
```

1. [Kiểm chứng từng thuật toán](scripts/verify-local.ts) gọi bộ chấm v2 thật, tắt dịch vụ Python và chặn `fetch`. Kết quả gồm 12 tình huống suy luận cấp độ, hai định dạng CV cho ba bối cảnh công việc và một trường hợp k‑NN. Dòng cuối phải có `estimate: 71`, `overall: 77` và `fetchCalls: 0`. Sai điều kiện sẽ làm lệnh trả mã lỗi.
2. [Đánh giá 40 CV](scripts/benchmark.ts) đo khả năng nhận diện nghề và so sánh thứ tự điểm. Đọc dòng `local` trong `evaluation/reports/local.md`. Các dòng `oldLocal` và `oldFull` được nạp từ dữ liệu lịch sử, không chạy lại mô hình.

Phần [đánh giá checkpoint 1.850](fit/README.md) dùng 128 cặp CV–JD để đo phân loại A/B/C. Đó là thí nghiệm riêng của phần mở rộng.

Bộ mẫu dùng để so sánh thay đổi trong mã nguồn. Cả 40 CV đều là dữ liệu giả lập, được tạo bằng [cùng một hàm](fixtures/cvs.ts) từ [tám tin tuyển dụng](fixtures/jobs.json). Bộ đánh giá tách biệt khỏi dữ liệu huấn luyện.

## Chạy lại

Chạy từ thư mục gốc sau khi cài các gói backend. Chế độ đầu chỉ cần Node.js. Chế độ thứ hai cần [dịch vụ Python](../ai-sidecar/README.md) phiên bản 2 đang chạy và cả hai model đã nạp.

```bash
bash evaluation/run.sh --local
AI_SIDECAR_URL=http://127.0.0.1:8001 bash evaluation/run.sh
```

Các báo cáo sinh vào `evaluation/reports/local.{json,md}` và `evaluation/reports/benchmark.{json,md}`. JSON có điểm và thời gian từng CV. Markdown có bảng so sánh. Các file sinh tự động được bỏ qua trong Git. [Bản báo cáo đã kiểm tra](results.md) lưu lại một lần chạy đầy đủ.

Chương trình trả mã thoát khác 0 khi thiếu mẫu, điểm nằm ngoài thang, cấu hình có model phải dùng dự phòng hoặc tỷ lệ nhận diện nghề theo JD và xếp hạng cặp giảm so với mốc tương ứng. Lỗi thời gian chờ cần được kiểm tra cùng log của dịch vụ Python.

## Cách đọc kết quả

- Mỗi nghề có năm hồ sơ gồm đủ kỹ năng, thiếu kỹ năng, trái nghề, ít kinh nghiệm và CV dài với phần kỹ năng ở cuối. Hai tỷ lệ xếp hạng dựa trên tám cặp mỗi loại, so sánh bằng dấu lớn hơn nghiêm ngặt.
- Nghề theo JD đo khả năng chọn đúng bộ trọng số khi đã biết tin tuyển dụng. Chỉ số không kèm JD đo nghề ghi trong CV. Nhiều mẫu có chức danh rõ ràng ở đầu trang.
- `oldLocal` và `oldFull` lấy từ [kết quả gốc](fixtures/baseline.json) đo trên mã trước thay đổi tại `ef934f8` (mã cục bộ trước khi loại cache là `97e1357`). Cờ `SCORING_VERSION=v1` chỉ thay công thức tổng hợp.
- `local` chạy hoàn toàn trong NestJS. Cột dự phòng 100% ở cấu hình này là có chủ đích. `semantic` thêm MiniLM và tắt NER. `full` dùng cả hai model.
- Precision, recall và F1 được cộng gộp theo từng cặp CV và kỹ năng trong tập từ vựng có nhãn. Bí danh được quy về cùng một kỹ năng. Kết quả gồm cả nhận diện NER và đối chiếu tên trong văn bản. Điểm này không đo riêng chất lượng của BERT. Kỹ năng ngoài tập đã gán nhãn không được tính.
- Độ trễ đo từng lần gọi bộ chấm nối tiếp, kể cả giao tiếp HTTP nếu có. Phép đo loại trừ đọc file, ghi MongoDB và thời gian khởi động model. P95 dùng thứ hạng làm tròn lên. Số liệu một lần chạy phụ thuộc vào máy và tải CPU.

## Nhận xét

Trong [lần đo này](results.md), cấu hình đầy đủ xếp hồ sơ đúng nghề trên hồ sơ trái nghề ở 8/8 cặp, tăng từ 7/8. Cả hai phiên bản xếp hồ sơ đủ kỹ năng cao hơn bản thiếu kỹ năng ở 8/8 cặp. Độ trễ tăng khi chạy cả hai model do xử lý thêm các đoạn cuối CV dài. Có thể chọn chế độ NestJS khi ưu tiên tốc độ. Chế độ chỉ ngữ nghĩa trong báo cáo là cấu hình của công cụ đánh giá.

Đây là phép thử hồi quy trên bộ mẫu nhỏ. Cần CV và JD thực tế có nhãn độc lập, bao gồm nhiều cách diễn đạt tiếng Việt, trước khi suy rộng kết quả sang chất lượng tuyển dụng.
