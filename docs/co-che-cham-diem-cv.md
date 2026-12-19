# Từ CV dạng PDF đến kết luận phù hợp với mô tả công việc

**NexCV · Môn Hệ thống thông minh · V3 mặc định · V4.1 thử nghiệm ở giai đoạn 2**

[Trang dự án](../README.md) · [Cơ sở lý thuyết và bài báo gốc của v2](he-thong-thong-minh.md) · [Huấn luyện bộ chấm cục bộ](../training/local-fit/README.md) · [Kết quả kiểm thử](../evaluation/local-fit/README.md)

[Sơ đồ 12 bước](#luong) · [Đọc PDF](#pdf) · [Chấm chất lượng](#chat-luong) · [Đối sánh JD](#doi-sanh) · [Nhận xét](#nhan-xet) · [Chạy ví dụ](#vi-du) · [ML và LLM](#mo-hinh) · [Độ chính xác](#do-chinh-xac) · [Thử nghiệm cải thiện](#thu-nghiem) · [Lộ trình và tiến độ](#lo-trinh) · [Kết quả v4](#ket-qua-v4) · [Tiến độ v4.1](#giai-doan-2-v41) · [Kiểm chứng độc lập](#kiem-chung-doc-lap)

> **Tiến độ ngày 19/12/2026.** [V4.1](#giai-doan-2-v41) đạt 63,73% trên 1.693 cặp validation, tăng 0,71 điểm phần trăm so với v4. Khi giữ riêng JD và cố định ngưỡng, accuracy tăng từ 48,38% lên 51,92%, nhưng recall B và C giảm. **Giai đoạn 2 chưa đạt 70–75%. Chưa chuyển sang giai đoạn 3.** Giữ v3 làm mặc định.

Khi một ứng viên tải CV lên để đối chiếu với mô tả công việc (JD), hệ thống trả lời ba câu hỏi riêng. Tài liệu có đủ dấu hiệu của một CV không? Nội dung CV đạt bao nhiêu điểm theo tiêu chí của nghề? Bằng chứng trong CV phù hợp đến đâu với yêu cầu của tin đang chọn?

**Hệ thống thể hiện khả năng suy luận ở đâu?** Các luật suy ra cấp độ từ chức danh, số năm và nội dung dự án. k-NN dùng các hồ sơ đã gán điểm để ước lượng chất lượng khi có mẫu đủ gần. XGBoost học từ các cặp CV–JD có nhãn để phân loại một cặp mới. Cuối cùng, hệ chuyên gia chọn nhận xét tiếng Việt theo các dữ kiện đã tìm thấy. V4 bổ sung bằng chứng cho từng yêu cầu và phân loại bằng Logistic Regression. V4.1 phối hợp hồi quy logistic và XGBoost theo độ tương đồng của JD với các tin đã học. Các phiên bản này chạy trên CPU, không cần LLM hay khóa API của dịch vụ AI.

| Kết quả | Đầu vào | Cách đọc trong phản hồi |
| --- | --- | --- |
| Tính hợp lệ | Tệp và văn bản CV | Nếu không đọc được hoặc không qua bộ lọc, API báo lỗi và dừng. |
| Chất lượng hồ sơ | CV và bộ tiêu chí nghề suy ra từ CV | `overall` là điểm 0–100. `grade` xếp từ A tốt nhất đến D yếu. |
| Độ phù hợp với tin | CV và JD có nội dung | `scoringMetadata.localFit.score` là điểm 0–100. `label` là A không phù hợp, B có tiềm năng phù hợp, C phù hợp. |
| Nhận xét tiếng Việt | Các kết quả trên, kỹ năng và luật suy luận | `review`, `level_assessment_reason`, `employer_insight` và các gợi ý. |

**Hai chữ A mang ý nghĩa khác nhau.** Hạng chất lượng A cho biết hồ sơ được chấm từ 80 điểm. Nhãn phù hợp A cho biết hệ thống dự đoán hồ sơ chưa phù hợp với tin đang xét. Một CV có thể đồng thời nhận cả hai. Điểm phù hợp cũng không cho biết xác suất được tuyển.

<a id="luong"></a>

## 1. Sơ đồ xử lý một yêu cầu

Các mục 1–6 trình bày v3. [Mục 11](#ket-qua-v4) chỉ rõ từng thay đổi ở v4. Luồng dưới đây dùng trang ứng viên với `VITE_USE_MOCK` tắt, `SCORING_VERSION=v3` và `AI_SIDECAR_ENABLED=false`. Mũi tên tách nhánh biểu diễn quan hệ phụ thuộc dữ liệu. [AiEngineService.analyzeCV](../backend/src/ai-engine/ai-engine.service.ts) thực thi các phép tính trong cùng tiến trình NestJS.

```mermaid
flowchart TD
    U["1. Gửi PDF và mã tin"] --> V["2. Kiểm tra quyền, tệp và tin"]
    V --> H{"3. Đã chấm?"}
    H -->|Chưa| L["Kiểm tra hạn mức"]
    H -->|Có| R["Trả bản đã lưu"]
    L --> P["4. Trích chữ bằng PDF.js"]
    P --> N{"5. Qua bộ lọc Naive Bayes?"}
    N -->|Không| E["Dừng và báo lỗi"]
    N -->|Có| K["6. Tìm nghề, kiểm tra cấu trúc và lấy dữ kiện"]
    K -->|Thiếu bằng chứng| E
    K -->|CV hợp lệ| Q["7. Luật nghề và k-NN tính điểm chất lượng"]
    K -->|CV hợp lệ| J{"8. Đủ dữ liệu JD?"}
    J -->|Có| T["9. TF-IDF, BM25 và khớp kỹ năng"]
    T --> X["10. XGBoost tính điểm phù hợp và nhãn A/B/C"]
    Q --> A["11. Hệ chuyên gia tạo nhận xét tiếng Việt"]
    J -->|Không, chỉ chấm CV| A
    X --> A
    A --> S["12. Lưu MongoDB và hiển thị kết quả"]
    classDef default fill:#f6f8fa,stroke:#66788a,color:#1d3449
    classDef quality fill:#e4f5ed,stroke:#2b7051,color:#174831
    classDef match fill:#fff3d9,stroke:#a46a16,color:#673f0b
    classDef stop fill:#fff0ec,stroke:#b8543a,color:#742915
    class Q quality
    class T,X match
    class E stop
```

Các lỗi quyền truy cập, loại tệp, tin hết hạn, hết lượt hoặc PDF không có chữ cũng dừng xử lý ngay tại bước tương ứng. Báo cáo phân biệt việc từ chối xử lý tài liệu với dự đoán **A – Không phù hợp** cho một CV đã qua kiểm tra.

**Khi đọc mã theo thứ tự gọi hàm**, sau khi qua Naive Bayes, `detectPrimaryRole` và `findNearestRoles` xác định nghề và ước lượng k-NN. `analyzeCVLocal` kiểm tra cấu trúc, tính các điểm thành phần. Tiếp đó `classifyLocalFit` xử lý JD nếu có. Sau khi đã có hai nhóm thông tin, `roleBase` và `blendScore` tính điểm chất lượng cuối, `ExpertSystemService.analyze` tạo nhận xét rồi `gradeFromScore` đổi điểm thành hạng. Sơ đồ gom các phép tính chất lượng vào bước 7 để phân biệt với nhánh đối sánh JD ở bước 8–10.

<a id="pdf"></a>

## 2. Từ tệp PDF đến văn bản có thể phân tích

### Bước 1. Gửi CV và định danh công việc

- **Đầu vào và phương pháp.** Ứng viên chọn tệp tại trang chấm CV. Nếu đi từ một tin cụ thể, trình duyệt lấy `jobId` từ địa chỉ trang. Dữ liệu biểu mẫu gồm `cv`, tùy trường hợp có `jobId`, `jobTitle` và `target_position`.
- **Kiểm tra phía trình duyệt.** [Giao diện](../frontend/src/hooks/useCvUploadPolicy.js) lấy danh sách định dạng và dung lượng được phép qua `GET /api/cv-scoring/upload-policy`. Máy chủ vẫn kiểm tra lại khi nhận tệp.
- **Công nghệ.** React, Vite, `FormData`, `XMLHttpRequest`, HTTP `multipart/form-data` và JWT đăng nhập. Trình duyệt gọi `POST /api/cv-scoring/candidate-score`. Thanh tiến trình chỉ đo số byte đã gửi. Khi đạt 100%, máy chủ có thể vẫn đang phân tích.
- **Đầu ra.** Máy chủ nhận tệp và mã tin. Controller ứng viên đọc `jobId` và `target_position`. Nội dung JD chính thức do máy chủ lấy theo mã tin. Nếu bật `VITE_USE_MOCK=true`, giao diện dùng dữ liệu mô phỏng và bỏ qua luồng thật.

[Màn hình tải CV](../frontend/src/pages/CV_AIScore/CVUploadPage.jsx) · [Hàm gửi tệp](../frontend/src/services/cvService.js)

### Bước 2. Kiểm tra người gọi, định dạng và thông tin tuyển dụng

- **Phương pháp.** Xác thực JWT, đối chiếu vai trò ứng viên, kiểm tra công tắc `cvScoreEnabled` và giới hạn tải lên. Bộ tiếp nhận cho phép một tệp, giới hạn mặc định 10 MiB và trần 15 MiB. Tệp PDF phải có phần mở rộng phù hợp và dãy byte đầu `%PDF-`. Việc đọc cấu trúc PDF thực sự diễn ra ở bước 4.
- **Thuật toán tra cứu.** Nếu có `jobId`, kiểm tra định dạng ObjectId, tìm bản ghi và so sánh thời điểm tạo tin với hạn dùng do quản trị viên thiết lập. Mã sai, tin không tồn tại hoặc đã hết hạn đều dừng yêu cầu. Không có `jobId` thì cho phép chấm chung.
- **Công nghệ và đầu ra.** NestJS, Passport/JWT, `FileInterceptor` của Multer, Node.js `Buffer`, Mongoose và MongoDB. Đầu ra gồm dữ liệu nhị phân của CV, người dùng và bản ghi tin nếu có.

[Controller](../backend/src/cv-scoring/cv-scoring.controller.ts) · [Chính sách tệp](../backend/src/cv-scoring/services/cv-upload-policy.ts) · [Tra cứu tin](../backend/src/jobs/jobs.service.ts)

### Bước 3. Nhận biết yêu cầu lặp và kiểm tra hạn mức

1. `SHA-256` trên toàn bộ byte của tệp tạo `cvHash`. Đổi tên cùng tệp vẫn có thể sử dụng kết quả trước. Xuất lại cùng nội dung thành tệp PDF khác byte có thể tạo khóa mới.
2. Chuẩn hóa Unicode NFC, khoảng trắng, loại trùng và sắp xếp các danh sách yêu cầu, thẻ. Băm tiêu đề, mô tả, các danh sách và vị trí mục tiêu thành `jobHash`.
3. Kết hợp hai mã băm với người dùng, mã tin, loại chấm và phiên bản. Trong cùng tiến trình, `Map` và `Promise` giúp các yêu cầu giống nhau cùng chờ một kết quả. MongoDB cho phép dùng lại bản ghi hợp lệ, có điểm trong khoảng 0–100 và `fallbackUsed=false`.
4. Nếu tìm thấy, trả `reused=true`, bỏ qua đọc PDF và suy luận, không tốn lượt mới. Nếu chưa có, kiểm tra số bản ghi tự chấm của ứng viên trong ngày. Mặc định là 5 lượt, có thể cấu hình. Các yêu cầu mới của cùng ứng viên được xử lý lần lượt trong tiến trình.

**Công nghệ và đầu ra.** `node:crypto`, TypeScript, Mongoose. Bước này trả kết quả có sẵn hoặc cho phép chấm mới. SHA-256 dùng để nhận biết đầu vào trùng nhau, không đo độ giống nhau về nội dung nghề nghiệp.

[Tạo khóa](../backend/src/cv-scoring/services/score-identity.ts) · [Điều phối, hạn mức và lưu trữ](../backend/src/cv-scoring/cv-scoring.service.ts)

### Bước 4. Trích xuất chữ trong PDF

**Thuật toán.** [CvDocumentParser](../backend/src/cv-scoring/services/cv-document-parser.service.ts) mở tệp bằng `pdfjs-dist` (PDF.js). Với từng trang, `getTextContent()` lấy các mảnh chữ kèm tọa độ. Khi tọa độ dọc lệch quá 5 đơn vị, bộ sắp xếp ưu tiên từ trên xuống. Trong cùng dải dòng, bộ sắp xếp đi từ trái sang phải. Chương trình ghép chữ trên dòng bằng dấu cách, ghép dòng và ngăn các trang bằng dòng trống.

**Tiền xử lý.** Chuẩn hóa NFC, thống nhất ký tự xuống dòng, loại ký tự lỗi và ký tự ẩn, thu gọn khoảng trắng và ghép lại một số tiêu đề in hoa bị tách chữ. Đầu ra là `{ text, mimeType }`. Từ đây bộ chấm dùng văn bản, không chấm trực tiếp màu sắc, ảnh chân dung hay phông chữ.

**Giới hạn.** PDF chỉ có ảnh quét và không có lớp chữ cần OCR trước khi tải. Nếu không trích ra chữ, API trả lỗi 400. Bố cục nhiều cột có thể làm lẫn thứ tự nội dung. DOCX đi qua Mammoth và DOC qua Antiword rồi dùng chung bước chuẩn hóa.

<a id="chat-luong"></a>

## 3. Xác thực nội dung và chấm chất lượng riêng của CV

### Bước 5. Lọc tài liệu bằng biến thể Naive Bayes

**Đầu vào.** Chuỗi `cvText` đã xử lý. Dưới 100 ký tự sau khi bỏ khoảng trắng hai đầu thì dừng. Với tài liệu dài hơn, [NaiveBayesService](../backend/src/ai-engine/algorithms/naive-bayes.service.ts) chuyển về chữ thường, tách từ đơn và cặp từ kề nhau, rồi đưa vào `Set` để mỗi đặc trưng chỉ được tính một lần.

**Phương pháp.** Với hai lớp CV và tài liệu khác, điểm log của mỗi lớp bắt đầu bằng $\ln(0{,}5)$. Cộng các hệ số log trong bảng tra cho những dấu hiệu thực sự xuất hiện. Từ như `experience` hoặc `đại học` có thể ủng hộ lớp CV, trong khi `invoice` hoặc `bibliography` có thể ủng hộ lớp kia.

$$
s_c=\ln(0{,}5)+\sum_{t\in T\cap V}\ell_{t,c},\qquad
p_\text{CV}=\frac{\exp(s_\text{CV})}{\exp(s_\text{CV})+\exp(s_\text{khác})}.
$$

**Công nghệ và quyết định.** TypeScript, bảng hệ số đặt trước, phép softmax ổn định số học. Ngưỡng đi tiếp là $p_\text{CV}\ge 0{,}35$ trước khi làm tròn. Các hệ số này được khai báo trong mã, độc lập với 6.294 cặp huấn luyện XGBoost. `confidence.naiveBayes` chỉ liên quan đến việc nhận diện tài liệu.

### Bước 6. Xác định nghề, kiểm tra cấu trúc và lấy dữ kiện

| Thứ tự | Phương pháp và thuật toán | Công nghệ, đầu ra |
| --- | --- | --- |
| 6.1. Xác định nghề chính | Tìm tên nghề trực tiếp rồi tra bảng ánh xạ, ưu tiên ba dòng đầu CV trước khi xét toàn văn. Nếu chưa có nghề, xếp hạng theo độ phủ kỹ năng có trọng số $r$, dùng $1-e^{-5r}$. | [KnnService](../backend/src/ai-engine/algorithms/knn.service.ts), regex Unicode, từ điển TypeScript. Trả `role` và gợi ý tối đa ba nghề có điểm dương. V3 không truyền JD vào hàm phát hiện nghề. |
| 6.2. Kiểm tra nội dung lần hai | Dò các mục kinh nghiệm, kỹ năng, học vấn. Cần ít nhất hai trong ba mục hoặc đủ bằng chứng thay thế. Hàm dự phòng đòi ít nhất ba trong bảy nhóm gồm mốc thời gian, công nghệ, động từ công việc, học vấn, liên hệ, chức danh và dự án. | [Cơ sở tri thức](../backend/src/cv-scoring/constants/knowledge-base.ts), regex và luật đếm. Nếu thất bại, dịch vụ trả lỗi 400 và không lưu điểm. |
| 6.3. Trích xuất dữ kiện | Chuẩn hóa bí danh kỹ năng, phát hiện chức danh, số năm, các khoảng làm việc, thành tích định lượng, bằng cấp và chứng chỉ. Quy đổi mốc thời gian về tháng, sắp xếp theo tháng bắt đầu rồi hợp các khoảng giao nhau trước khi lấy số năm tròn. | TypeScript, [từ điển kỹ năng](../backend/src/cv-scoring/constants/skill-vocabulary.ts), [thuật toán hợp khoảng](../backend/src/cv-scoring/constants/experience.ts). Trả thành phần điểm, điểm mạnh và gợi ý. Nếu không tìm được nghề hợp lệ, cơ sở tri thức có nhánh dự phòng `backend`. |
| 6.4. Phân biệt bằng chứng kỹ năng | Tìm các kỹ năng đã khớp với nghề trong đoạn kinh nghiệm hoặc dự án. Kỹ năng nằm trong đoạn này vào `used_in_projects`, số còn lại vào `listed_only`. | [TfIdfService.classifySkills](../backend/src/ai-engine/algorithms/tfidf.service.ts) dùng regex theo tiêu đề mục và từ điển. Đây là dấu hiệu văn bản, chưa xác minh năng lực thực tế. |

Tên dịch vụ `KnnService` bao gồm cả xếp hạng nghề theo từ điển và tìm hồ sơ mẫu. Phép k-NN dùng để ước lượng điểm ở bước tiếp theo.

### Bước 7. Tính điểm chất lượng theo nghề

**Hệ luật chấm sáu thành phần.** [analyzeCVLocal](../backend/src/cv-scoring/constants/knowledge-base.ts) dùng các mức tối đa sau trước khi chuẩn hóa.

| Thành phần | Tối đa | Cách tính trong cơ sở tri thức |
| --- | ---: | --- |
| Kỹ năng chuyên môn | 45 | Cộng trọng số các kỹ năng tìm thấy, chia cho tổng trọng số kỹ năng lõi có trọng số từ 2. Chặn tỷ lệ $r$ ở 1 rồi làm tròn $45(1-e^{-6r})$. |
| Kinh nghiệm | 25 | Điểm theo cấp độ, mốc thời gian và số năm tự khai, công ty nhận diện được, thành tích có số liệu, dấu hiệu mã nguồn mở. Trừ điểm nếu mô tả mơ hồ vượt ngưỡng. |
| Học vấn | 10 | Dò bậc học, trường, chuyên ngành và quy đổi GPA khi nhận diện được. |
| Chứng chỉ | 10 | Khớp mẫu chứng chỉ và giới hạn tổng điểm. |
| Kỹ năng mềm | 5 | Dò cụm từ trong từ điển theo văn bản đã chuẩn hóa. |
| Trình bày | 5 | Kiểm tra mục còn thiếu và thông tin liên hệ trên lớp chữ. |

**Trung bình có trọng số.** V3 quy đổi thành bốn tỷ lệ trên thang 100 gồm kỹ năng, kinh nghiệm, học vấn cộng chứng chỉ, trình bày cộng kỹ năng mềm. [Bảng trọng số nghề](../backend/src/ai-engine/scoring/scoring-weights.ts) cung cấp $w_i$. Tiêu chí từ khóa JD có trọng số bằng 0 trong v3. Vì thế [bộ tính điểm](../backend/src/ai-engine/scoring/scoring-calculator.ts) chia cho tổng trọng số còn hiệu lực.

$$
P=\frac{\sum_i w_i x_i}{\sum_i w_i}.
$$

**Hồi quy k-NN có trọng số Jaccard.** Từ tập từ của CV và [các mẫu đã gán điểm](../backend/src/cv-scoring/constants/cv-training-samples.ts), lọc theo nghề, giữ tối đa ba mẫu gần nhất có $J_i\ge 0{,}05$. Với $S$ là tập từ CV, $S_i$ là tập từ mẫu và $y_i$ là điểm mẫu, tính

$$
J_i=\frac{|S\cap S_i|}{|S\cup S_i|},\qquad
K=\operatorname{round}\left(\frac{\sum_i J_i y_i}{\sum_i J_i}\right).
$$

Có mẫu đủ gần thì `overall` bằng $\operatorname{round}(0{,}8P+0{,}2K)$. Nếu không có mẫu, `knnScore=null` và `overall` bằng $\operatorname{round}(P)$. Các mẫu k-NN riêng biệt với bộ dữ liệu cặp CV–JD.

**Đầu ra.** TypeScript tính điểm và [đổi hạng](../backend/src/ai-engine/scoring/scoring-grade.ts) A từ 80, B từ 65, C từ 50 và D dưới 50. Với cùng văn bản CV và cùng cấu hình tại thời điểm chấm, đổi JD không làm thay đổi điểm này.

<a id="doi-sanh"></a>

## 4. Đối chiếu CV với một JD cụ thể

### Bước 8. Ghép JD và chuẩn hóa hai văn bản

**Dữ liệu nào được sử dụng?** [AiEngineService](../backend/src/ai-engine/ai-engine.service.ts) nối mô tả công việc với các yêu cầu và thẻ đã cắt khoảng trắng, bỏ phần rỗng và loại trùng. Khi phần này đủ nội dung, tên việc được đặt ở đầu. Mức lương, địa điểm, phúc lợi và trường cấp bậc của bản ghi tin không tự tham gia phép tính nếu chúng không có trong văn bản đã ghép.

| Trường hợp | Phản hồi v3 |
| --- | --- |
| Chỉ nhập tên vị trí, không có mô tả, yêu cầu hoặc thẻ | `hasJd=false`, không trả `localFit`. |
| Có mô tả, yêu cầu hoặc thẻ nhưng toàn bộ JD ghép hoặc CV không còn từ hợp lệ sau xử lý | Cũng bỏ qua phân loại và chỉ trả phần chấm CV nếu CV đã vượt các bộ lọc. |
| Có từ hợp lệ nhưng không nhận diện được kỹ năng trong JD | Vẫn phân loại bằng các tín hiệu văn bản. `skillCoverage=null`. |
| Có kỹ năng trong JD, CV không khớp kỹ năng nào | `skillCoverage=0`. Bộ phân loại vẫn xem xét những đặc trưng khác. |

**Phương pháp và công nghệ.** [fitTokens](../backend/src/ai-engine/algorithms/local-fit-features.ts) dùng TypeScript, biểu thức chính quy Unicode và từ điển. Hàm loại email và liên kết HTTP, tách một số từ bị dính theo chữ hoa, chuẩn hóa `C++` thành `cpp` trước khi tách từ. Hàm [tokenize](../backend/src/ai-engine/algorithms/tfidf.service.ts) xử lý các cụm như `Node.js` và `machine learning`, chuyển chữ thường, lọc từ dừng. Bộ trích xuất tiếp tục lọc từ quá dài hoặc chứa chuỗi từ ba chữ số, quy đổi bí danh và trích riêng tập kỹ năng. Ví dụ, `Node.js` và `NodeJS` cùng chỉ `nodejs`. `JavaScript` và `Java` vẫn là hai kỹ năng khác nhau.

**Đầu ra.** Hai danh sách từ có thể lặp để đếm tần suất và hai tập kỹ năng không trùng. Bộ dò kỹ năng ưu tiên tên đầy đủ dài nhất ở mỗi vị trí. Ví dụ, `Node.js` không bị tính thêm một lần cho bí danh `js` của JavaScript. CV tiếng Anh vẫn có thể nhận nhận xét tiếng Việt ở bước 11. Nhánh này không dịch toàn bộ hai văn bản sang cùng ngôn ngữ, nên cách diễn đạt khác nhau có thể làm mất tín hiệu khớp.

### Bước 9. Biến cặp văn bản thành đặc trưng số

[vectorize và compareDocuments](../backend/src/ai-engine/algorithms/local-fit-features.ts) sử dụng thống kê có sẵn trong [fit-v3.json](../backend/src/ai-engine/algorithms/fit-v3.json). Tập huấn luyện có $N=870$ tài liệu phân biệt gồm 521 CV và 349 JD. Một CV ghép với nhiều tin vẫn chỉ đóng góp một lần vào tần suất tài liệu. Từ vựng có 5.457 mục xuất hiện trong JD và ít nhất ba tài liệu huấn luyện.

**TF-IDF và cosine.** $tf_{t,d}$ là số lần từ $t$ xuất hiện trong tài liệu $d$. $df_t$ là số tài liệu huấn luyện chứa từ đó. Với các từ có mặt, tính trọng số rồi chuẩn hóa độ dài vector theo chuẩn L2.

$$
\begin{aligned}
w_{t,d}&=(1+\ln tf_{t,d})\left(1+\ln\frac{1+N}{1+df_t}\right) \\
v_d&=\frac{w_d}{\lVert w_d\rVert_2} \\
\mathrm{tfidf}&=v_\text{CV}\cdot v_\text{JD}.
\end{aligned}
$$

Cosine cao khi hai văn bản cùng nhấn mạnh những từ quan trọng. Từ ngoài từ vựng vẫn được tính trong độ tương đồng với $df_t=1$, nhưng không tạo cột mới cho cây quyết định.

**BM25 chuẩn hóa.** JD đóng vai trò truy vấn và CV là tài liệu cần tìm. Từ xuất hiện thêm nhiều lần trong CV đem lại mức tăng nhỏ dần. Phép chuẩn hóa theo độ dài giảm lợi thế của văn bản dài. Với $L$ là số từ CV sau lọc, $\bar L\approx607{,}09$ là trung bình của phần học, $k_1=1{,}5$ và $b=0{,}75$, dự án dùng

$$
\begin{aligned}
q_t&=tf_{t,\text{JD}}\ln\frac{N+1}{df_t+0{,}5} \\
D&=k_1(1-b+bL/\bar L) \\
\mathrm{bm25}&=\frac{\sum_{t\in\text{JD}}q_t\,tf_{t,\text{CV}}/(tf_{t,\text{CV}}+D)}{\sum_{t\in\text{JD}} q_t}.
\end{aligned}
$$

Đây là biến thể đưa kết quả về khoảng 0–1. V3 đưa giá trị này vào bộ phân loại. Hàm tính độ phủ từ khóa của v2 là một phép tính khác.

**Đối sánh kỹ năng.** Ký hiệu $S$ là tập kỹ năng CV, $R$ là tập kỹ năng JD. Tập tìm thấy là $S\cap R$, tập chưa thấy là $R\setminus S$. Độ phủ bằng $|S\cap R|/|R|$ khi $R$ có phần tử. Bộ đặc trưng lưu giá trị số 0 cùng `jdSkills=0` khi không tìm thấy yêu cầu kỹ năng nào. Giao diện nhận `null` trong trường hợp này. Các kỹ năng được đếm theo tập hợp, nên lặp một kỹ năng nhiều lần không tăng độ phủ.

**Ghép vector đầu vào XGBoost.** Các biến số được chuẩn hóa bằng $z=(x-\mu)/\sigma$ với thông số học trên train. Có 15 đại lượng, sau đó là ba khối thưa theo đúng thứ tự từ vựng.

| Nhóm | Trường hoặc cách tính | Số chiều |
| --- | --- | ---: |
| Tương đồng chính | `tfidf`, `bm25`, `skillCoverage` | 3 |
| Độ phủ từ | `jdCoverage`, `cvCoverage`, `weightedCoverage`, `shared` | 4 |
| Độ dài và số từ phân biệt | `cvLength`, `jdLength`, `cvTerms`, `jdTerms` | 4 |
| Thống kê kỹ năng | `matchedSkills` dạng số đếm, `cvSkills`, `jdSkills`, `skillPrecision` | 4 |
| Nội dung CV | Các tọa độ TF-IDF của CV thuộc từ vựng | 5.457 |
| Nội dung JD | Các tọa độ TF-IDF của JD thuộc từ vựng | 5.457 |
| Phần giao | Nhân hai tọa độ cùng từ rồi chuẩn hóa L2 vector tích nếu khác 0 | 5.457 |
| **Tổng** | **15 + 3 × 5.457** | **16.386** |

**Công nghệ.** Khi huấn luyện, Python dùng NumPy và ma trận thưa SciPy. Khi suy luận, TypeScript dùng `Map` và `Math.fround` để giữ tọa độ có giá trị và mô phỏng phép tính float32. Việc một tọa độ không tồn tại có ý nghĩa khi duyệt cây ở bước 10.

### Bước 10. Suy luận bằng XGBoost và chuyển thành điểm phù hợp

**Bộ phân loại.** [classifyLocalFit](../backend/src/ai-engine/algorithms/local-fit.ts) đọc tập cây đóng gói cùng backend. Bản v3 đã học 350 vòng boosting, mỗi vòng có ba cây tương ứng A, B, C, tổng cộng 1.050 cây sâu tối đa 5. Trong giai đoạn học, mỗi vòng bổ sung cây để điều chỉnh sai số của tập cây đã có theo hàm mất mát phân loại nhiều lớp. [Chen và Guestrin, *XGBoost: A Scalable Tree Boosting System* (PDF)](https://arxiv.org/pdf/1603.02754) mô tả tối ưu cây và cách chọn nhánh cho giá trị thiếu. Số vòng, độ sâu và ngưỡng trong dự án do thí nghiệm riêng quyết định.

**Suy luận cho một cặp.**

1. Khởi tạo ba điểm thô $m_A,m_B,m_C$ từ tệp mô hình.
2. Ở mỗi nút, so sánh một đặc trưng với ngưỡng đã học. Giá trị nhỏ hơn ngưỡng đi trái, còn lại đi phải. Tọa độ thưa bị thiếu đi theo nhánh mặc định mà cây đã học.
3. Tới lá, cộng giá trị lá vào điểm thô của lớp tương ứng. Lặp đủ 1.050 cây. Các cây có thể xét đồng thời từ vựng riêng của CV, từ riêng của JD, phần giao và các tỷ lệ ở bước 9.
4. Chuẩn hóa các điểm thô với ngưỡng tương đối $t=(1, 1{,}05, 0{,}70)$. Ba hệ số cộng thêm trực tiếp từ TF-IDF, BM25 và kỹ năng ở bản xuất này đều bằng 0. Các cây vẫn sử dụng cả ba đặc trưng khi rẽ nhánh.

$$
\begin{aligned}
u_k&=\frac{\exp(m_k-\max_j m_j)}{t_k} \\
q_k&=\frac{u_k}{\sum_j u_j} \\
\hat y&=\arg\max_k q_k \\
\mathrm{score}_{\mathrm{fit}}&=\operatorname{round}(50q_B+100q_C).
\end{aligned}
$$

**Ý nghĩa.** Nhãn lấy lớp có giá trị lớn nhất. Điểm lấy trung bình có trọng số của ba mức quy ước A = 0, B = 50, C = 100. Không thể suy ngược nhãn chỉ bằng hai ngưỡng điểm cố định. Các $q_k$ đã điều chỉnh ngưỡng, chưa được kiểm chứng là xác suất tuyển dụng. API trả nhãn, điểm và các tín hiệu đối sánh, không trả ba điểm thô này.

<a id="nhan-xet"></a>

## 5. Từ kết quả thuật toán đến giao diện

### Bước 11. Suy luận cấp bậc và tạo nhận xét

**Thuật toán.** [ExpertSystemService](../backend/src/ai-engine/algorithms/expert-system.service.ts) trích dữ kiện, sắp xếp 12 luật theo độ ưu tiên và chọn luật đầu tiên thỏa điều kiện. Ví dụ, chức danh Senior kèm ít nhất bốn năm kinh nghiệm kích hoạt luật ưu tiên 90 nếu chưa có luật cao hơn khớp. Hàm còn xem xét chất lượng mô tả dự án, đề xuất nội dung phỏng vấn và rủi ro khi tiếp nhận.

| Nhãn phù hợp v3 | Ý nghĩa | `employer_insight.hire_recommendation` |
| --- | --- | --- |
| A | Không phù hợp | Không phù hợp |
| B | Có tiềm năng phù hợp | Cân nhắc |
| C | Phù hợp | Nên mời phỏng vấn |
| Không có `localFit` | Chưa đủ thông tin đối sánh | Chưa có mô tả công việc |

**Công nghệ.** Hệ luật và mẫu chuỗi tiếng Việt trong TypeScript. Hàm ghép điểm chất lượng, cấp bậc, điểm phù hợp, số kỹ năng khớp và tối đa ba kỹ năng chưa thấy. `strengths` và `improvements` lấy từ cơ sở tri thức. Không có câu lệnh gửi CV cho mô hình sinh văn bản trong v3.

**Giới hạn giải thích.** Có thể truy ra luật đã chọn cho cấp bậc và đối chiếu từng kỹ năng. Danh sách kỹ năng thiếu chỉ là bằng chứng quan sát được. Mẫu nhận xét chưa phân rã tác động từng từ hoặc từng yêu cầu lên quyết định của 1.050 cây. Vì thế không nên kết luận hệ thống chọn A chỉ vì thiếu một kỹ năng cụ thể.

### Bước 12. Lưu, trả kết quả và hiển thị

- **Phương pháp.** [CvScoringService](../backend/src/cv-scoring/cv-scoring.service.ts) kiểm tra `isValidCv`. Với yêu cầu ứng viên hợp lệ, dịch vụ lưu tệp gốc, MIME, mã người dùng, tin, phiên bản, mã băm, điểm, siêu dữ liệu và kết quả phân tích vào [bản ghi CvScore](../backend/src/cv-scoring/schemas/cv-score.schema.ts). Hệ thống phát tín hiệu cập nhật bảng quản trị sau khi lưu.
- **Công nghệ.** MongoDB, Mongoose, NestJS, JSON và React. [Trang kết quả](../frontend/src/pages/CV_AIScore/CVUploadPage.jsx) và [ScoreExplanation](../frontend/src/components/ScoreExplanation.jsx) trình bày điểm, nhãn và bằng chứng. Lịch sử đọc qua `GET /api/cv-scoring/history`. Máy chủ lưu cả tệp gốc nên việc loại email ở bước 8 chỉ áp dụng cho đầu vào đối sánh.
- **Nhánh nhà tuyển dụng.** `POST /api/cv-scoring/score/:jobId` yêu cầu quản trị viên hoặc chủ tin. Tệp có thể đến từ yêu cầu tải mới hoặc đơn ứng tuyển. Nếu có `candidateId`, hệ thống kiểm tra đơn, lưu theo ứng viên và liên kết `aiScoreId`. Khi chấm tệp rời không có mã ứng viên, dịch vụ không lưu lịch sử cá nhân. Trường `data.score` thang 1–10 của phản hồi cũ được suy ra từ `overall`. Muốn lấy độ phù hợp, đọc `data.scoringMetadata.localFit`.

<a id="vi-du"></a>

## 6. Ví dụ kiểm chứng từ một tệp PDF mẫu của dự án

Dùng [resume.pdf](../backend/test/fixtures/resume.pdf) và tin [Node.js Backend Developer](../backend/src/seed.ts) với yêu cầu có kinh nghiệm Node.js ít nhất hai năm, hiểu MongoDB và ưu tiên NestJS. Mô tả công việc cũng đề cập API. Đây là ví dụ kiểm tra cách tính, không có nhãn chuẩn của nhà tuyển dụng cho cặp này.

Sau khi cài các gói backend, chạy từ thư mục gốc để [kiểm chứng ví dụ](../evaluation/scripts/verify-local-v3.ts). Lệnh gọi trực tiếp bộ đọc PDF và bộ chấm, không khởi động cơ sở dữ liệu. Bộ kiểm thử ở mục 7.2 kiểm tra thêm phần HTTP và lưu trữ.

```bash
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local-v3.ts
```

Chương trình kiểm tra PDF trắng bị từ chối, chấm cùng tệp ở ba tình huống và in JSON. Khi chấm chung hoặc chỉ cung cấp tên việc, kết quả có `hasJd=false`. Khi truyền đủ [các trường của tin](../evaluation/fixtures/node-job.ts), kết quả có thêm `localFit`. Dòng `fetchCalls` phải bằng 0.

**Kiểm chứng qua HTTP.** Trong một lần kiểm tra riêng với NestJS, Supertest và MongoDB tạm, ứng viên đăng nhập và tải `resume.pdf` lên hai lần, lần đầu chấm chung và lần sau chọn tin Node.js. Cả hai phản hồi HTTP 201 có `overall=70`. Gửi lại cùng tệp và tin lần thứ ba trả đúng mã kết quả cũ với `reused=true`. Lịch sử chỉ có hai bản ghi. Tệp [blank.pdf](../backend/test/fixtures/blank.pdf) trả HTTP 400 và không thêm bản ghi.

| Điểm quan sát | Kết quả chạy v3 |
| --- | --- |
| Nghề và cấp bậc | `backend`, Senior theo luật chức danh và số năm |
| Bốn điểm thành phần | Kỹ năng 75,56. Kinh nghiệm 100. Học vấn và chứng chỉ 0. Trình bày và kỹ năng mềm 50. |
| Trọng số nghề trước khi chuẩn hóa | 38, 32, 15, 7. Từ khóa JD bị bỏ khỏi điểm chất lượng, tổng còn 92. |
| Điểm theo nghề | $(38\times(34/45\times100)+32\times100+15\times0+7\times50)/92=69{,}7947$ |
| Ước lượng k-NN | Không có mẫu đủ gần, `knnScore=null`. |
| **Chất lượng** | **70/100, hạng B – Khá**. Chấm lại cùng CV không có JD vẫn cho 70. |
| Đối sánh | Cosine TF-IDF 0,20924. BM25 chuẩn hóa 0,19016. Có `nodejs` và `nestjs`. Chưa tìm thấy `api` và `mongodb`. Độ phủ 2/4 = 50%. |
| Ba điểm thô sau các cây | $m_A=0{,}27650$, $m_B=0{,}19906$, $m_C=-1{,}06212$. |
| Sau điều chỉnh và chuẩn hóa | $q_A=0{,}44326$, $q_B=0{,}39070$, $q_C=0{,}16604$. A lớn nhất. |
| **Phù hợp** | **36/100, nhãn A – Không phù hợp**, do $50\times0{,}39070+100\times0{,}16604\approx36{,}14$. |

Đoạn `review` thực tế được ghép bằng mẫu câu ở bước 11.

> Chất lượng CV đạt 70/100. Cấp độ ước tính là Senior. Mức độ phù hợp với công việc đạt 36/100 (không phù hợp). CV có 2/4 kỹ năng nhận diện được trong mô tả công việc. Chưa tìm thấy api, mongodb trong CV.

![Giao diện chấm CV chung và chấm theo tin Node.js](../evaluation/local-fit/demo.png)

Ví dụ cho thấy ba đại lượng khác nhau ngay trên cùng một hồ sơ. Điểm 70 đo chất lượng, tỷ lệ 50% chỉ đo số kỹ năng nhận diện được và điểm 36 tổng hợp kết quả phân loại. Bản v3 chưa có bước kiểm chứng riêng rằng người viết CV đã sử dụng Node.js đủ hai năm. Ngưỡng số năm trong JD không tự trở thành điều kiện loại bắt buộc. Xem [cùng tệp khi bật v4](#vi-du-v4) để đối chiếu phần giải thích.


<a id="mo-hinh"></a>

## 7. Mô hình nào thực sự chạy và mô hình nào đã dùng để thử nghiệm?

**Học máy (ML)** gồm nhiều cách học quy luật từ dữ liệu. Học sâu dùng mạng nơ-ron nhiều lớp. Các mô hình ngôn ngữ lớn (LLM) như Qwen thuộc nhóm học sâu. Có trọng số hoặc tiêu tốn nhiều CPU chưa đủ để kết luận một chương trình dùng mạng nơ-ron hay LLM.

| Thành phần | Cách hoạt động và công nghệ | Vai trò trong dự án |
| --- | --- | --- |
| Luật, từ điển, Naive Bayes với bảng log đặt sẵn, k-NN | TypeScript, tra cứu, tính toán và đối chiếu mẫu | Chạy khi chấm v3 và v4. Một số trọng số do người phát triển đặt, một số điểm lấy từ mẫu gán sẵn. |
| TF-IDF, cosine, BM25 | Thống kê từ và truy hồi thông tin | Sinh đặc trưng khi có JD. Không cần mạng nơ-ron. |
| [Logistic Regression đa lớp, Jurafsky và Martin (PDF)](https://web.stanford.edu/~jurafsky/slp3/4.pdf) | Học hệ số tuyến tính cho từng lớp rồi dùng softmax. Không cần tầng ẩn. Python, scikit-learn. | Đối chứng ở v3. Bộ phân loại đã chọn của v4, tính trực tiếp bằng TypeScript khi có JD. |
| [Random Forest, Breiman (PDF)](https://www.stat.berkeley.edu/~breiman/randomforest2001.pdf) | Nhiều cây học từ các mẫu lấy có hoàn lại và tập đặc trưng ngẫu nhiên. Gộp dự đoán của cây. Python, scikit-learn. | Đối chứng khi huấn luyện ngoại tuyến. |
| XGBoost | Học tuần tự ngưỡng chia, nhánh khi thiếu dữ liệu và giá trị lá. Python, `xgboost-cpu` để học. TypeScript đọc các cây trong JSON để dự đoán. | Bộ phân loại đang tích hợp ở v3, không dùng mạng nơ-ron. |
| MiniLM, BERT và Qwen | Mạng nơ-ron Transformer, Python, PyTorch, dịch vụ FastAPI tùy chọn | Dành cho luồng cũ khi bật cấu hình tương ứng. V3 và v4 bỏ qua cả ba. |

### 7.1. Ba mô hình ngôn ngữ có sẵn trong dự án

Tên cụ thể và phiên bản lưu ở [model_sources.py](../ai-sidecar/model_sources.py). Trong v1/v2, [HuggingFaceService](../backend/src/ai-engine/algorithms/huggingface.service.ts) có thể gửi văn bản đã trích xuất tới dịch vụ Python nội bộ.

| Mô hình và đường gọi | Phương pháp | Đầu ra và tác động |
| --- | --- | --- |
| `sentence-transformers/all-MiniLM-L6-v2` qua [`/analyze`](../ai-sidecar/main.py) | Chia đoạn, mã hóa thành vector ngữ nghĩa. Với từng đoạn JD, lấy cosine cao nhất với các đoạn CV, sau đó tính trung bình có trọng số theo số token. | Tín hiệu `semanticScore` hỗ trợ điểm tổng khi có dữ liệu thích hợp. |
| `yashpwr/resume-ner-bert-v2` qua [`/analyze`](../ai-sidecar/main.py) | BERT phân loại token để nhận diện thực thể (NER), kết hợp bí danh và dò cụm từ trong CV. | Kỹ năng nhận diện được và `skillMatchScore` khi có yêu cầu để so sánh. |
| `Qwen/Qwen2.5-1.5B-Instruct` với [adapter bước 1.850](../ai-sidecar/checkpoints/fit-1850) qua [`/fit`](../ai-sidecar/fit_classifier.py) | LLM đã được tinh chỉnh bằng LoRA. Đầu vào theo mẫu hội thoại, tối đa 1.536 token. Đọc điểm dự đoán tại vị trí cuối cho ba lựa chọn A, B, C. | Nhãn riêng trong `scoringMetadata.fit`. Không cộng vào `overall` và không viết đoạn `review`. |

Ở v2, khi đủ cả hai tín hiệu, [blendScore](../backend/src/ai-engine/scoring/scoring-calculator.ts) kết hợp 70% điểm cơ sở, 15% ngữ nghĩa và 15% kỹ năng. Nếu chỉ có ngữ nghĩa, tỷ lệ là 80/20. Nếu chỉ có khớp kỹ năng, tỷ lệ là 85/15. Nếu thiếu cả hai, điểm cơ sở chiếm 100%. Việc đặt `AI_FIT_ENABLED=false` chỉ tắt Qwen trong luồng này. Một LLM có thể chạy trên máy cục bộ mà không cần khóa API thương mại.

Ở v3 và v4, [nhánh điều phối](../backend/src/ai-engine/ai-engine.service.ts) bỏ qua các cuộc gọi Python ngay cả khi các cờ mô hình được bật. Có thể kiểm tra `scoringVersion` bằng `v3` hoặc `v4`, `semanticStatus="skipped"`, `nerStatus="skipped"`, `confidence.huggingFace=null` và sự vắng mặt của `scoringMetadata.fit`. Khi có JD hợp lệ, `scoringMetadata.localFit.method` ghi `XGBoost` ở v3 và `Logistic Regression` ở v4. JWT đăng nhập chỉ phục vụ phân quyền trong ứng dụng.

### 7.2. Khi nào thuật toán học, khi nào thuật toán dự đoán?

Bảng này dùng v3 làm ví dụ. V4 có cùng ranh giới giữa học ngoại tuyến và suy luận trong ứng dụng. Xem [quá trình chọn tham số v4](#huan-luyen-v4).

| Giai đoạn | Thao tác |
| --- | --- |
| Chuẩn bị dữ liệu | [dataset.py](../training/local-fit/dataset.py) kiểm tra SHA-256 và phân tách 7.987 cặp CV–JD có nhãn thành 6.294 cặp train và 1.693 cặp validation. Số cặp khác số CV phân biệt, toàn bộ có 643 CV và 351 JD. |
| Chọn cấu hình | [train.py](../training/local-fit/train.py) chia train thành năm phần theo nhóm CV với seed 42. Mỗi lượt học trên bốn phần, dự đoán phần còn lại. Tính lại thống kê từ vựng, chuẩn hóa trên phần học. Chọn theo số cặp đúng, dùng macro-F1 khi cần phân định. |
| Học và xuất bản | [export.py](../training/local-fit/export.py) học lại cấu hình XGBoost đã chọn trên toàn bộ train và xuất tập cây, từ vựng, thống kê, ngưỡng. Thử 22 cấu hình trên nhiều phần và tìm ngưỡng khiến CPU bận khi huấn luyện. |
| Phục vụ người dùng | NestJS nạp tệp đã xuất, tính đặc trưng cho một cặp và duyệt cây. Một lần tải CV không chạy huấn luyện, không cập nhật trọng số và không thêm CV vào bộ dữ liệu học. |
| Kiểm chứng | [evaluate.py](../training/local-fit/evaluate.py) và [check-engine.ts](../training/local-fit/check-engine.ts) so sánh nhãn và điểm của Python với TypeScript. Bản đã đóng gói khớp trên 7.987/7.987 cặp khi gọi trực tiếp bộ phân loại. Sự trùng khớp giữa hai cách triển khai khác với độ đúng so với nhãn gốc. |

Để chạy bản dùng cho môn học sau khi cài các gói theo [README](../README.md), thực hiện tại thư mục gốc.

```bash
SCORING_VERSION=v3 AI_SIDECAR_ENABLED=false VITE_USE_MOCK=false ./start-all.sh
```

Để kiểm tra cơ chế tách hai điểm, xử lý JD trống và việc bỏ qua dịch vụ mô hình, chạy bộ kiểm thử chấm điểm.

```bash
(cd backend && npm run test:scoring)
```

<a id="do-chinh-xac"></a>

## 8. Độ chính xác của v3 và giới hạn của phép đo

Bộ dữ liệu có nhãn phù hợp A/B/C, chưa có nhãn chuẩn cho điểm chất lượng hoặc chất lượng câu nhận xét. [Bảng kết quả gốc](../evaluation/local-fit/results.json) đo phân loại từ văn bản. Nhiễu do quét ảnh, trích xuất PDF hoặc giao diện không được mô phỏng đầy đủ trong 1.693 cặp này.

| Phương pháp | Đúng trên 1.693 cặp | Accuracy | Macro-F1 | Recall B | Recall C |
| --- | ---: | ---: | ---: | ---: | ---: |
| Luôn chọn A | 896 | 52,92% | 0,2307 | 0% | 0% |
| V2 cục bộ | 713 | 42,11% | 0,3042 | 29,52% | 4,75% |
| Logistic Regression | 1.074 | 63,44% | 0,6068 | 45,48% | 67,93% |
| Random Forest | 1.019 | 60,19% | 0,5547 | 30,32% | 68,17% |
| XGBoost v3 | 1.062 | 62,73% | 0,5976 | 43,88% | 67,22% |

- **Mẫu số.** Có 32 cặp bị bộ lọc chặn. Bảng dùng quy ước gán A cho các cặp đó để so với lần đo cũ. Ứng dụng từ chối tài liệu và không trả nhãn. Nếu chỉ tính 1.661 cặp đi qua bộ lọc, XGBoost đúng 1.053 cặp (63,40%).
- **Chọn mô hình.** XGBoost đứng đầu khi kiểm tra chéo trên train (69,86%), Logistic Regression đạt 69,54%. Trên validation, thứ tự đảo lại với chênh lệch 12 cặp. Độ đúng 98,67% khi chấm lại train của XGBoost cho thấy nguy cơ học quá khớp.
- **Các lỗi đáng chú ý.** V3 xếp 170/376 cặp B vào A và 153/896 cặp A vào C. Accuracy đo tỷ lệ đúng chung. Recall B/C đo tỷ lệ tìm đúng từng nhóm. Macro-F1 lấy trung bình F1 của ba lớp, giúp phát hiện tình huống hệ thống chỉ giỏi nhãn đông nhất.
- **Độ khái quát.** Có 122 CV validation tách khỏi 521 CV train nhưng chỉ 3/1.693 cặp có JD chưa gặp. Kết quả chủ yếu phản ánh CV mới trên các tin đã biết. Chưa có đủ bằng chứng cho tin hoàn toàn mới hoặc cho mọi cặp CV tiếng Anh và JD tiếng Việt.
- **So với LLM.** Trên [cùng 128 cặp đối chiếu](../evaluation/fit/README.md), XGBoost v3 đúng 81, Qwen 1.850 CPU đúng 91 và T4 đúng 92 theo kết quả lưu sẵn. Đây là tập con của validation đã được dùng để so sánh checkpoint. Không so trực tiếp tỷ lệ trên 128 cặp với tỷ lệ trên 1.693 cặp.


<a id="thu-nghiem"></a>

## 9. Nghiên cứu và thử nghiệm cải thiện độ chính xác

Phần này mô tả thí nghiệm ngoại tuyến trên CPU. Luồng 12 bước của v3 ở trên vẫn giữ nguyên. Không có thử nghiệm nào dùng nhãn dự đoán của Qwen, tải mô hình ngôn ngữ hoặc gọi dịch vụ AI bên ngoài.

### 9.1. Có nên kết hợp ba bộ phân loại?

**Giả thuyết.** Nếu Logistic Regression, Random Forest và XGBoost sai ở các cặp khác nhau, một cách gộp phù hợp có thể sửa được nhiều lỗi hơn số lỗi mới phát sinh. [Kittler và cộng sự, *On Combining Classifiers*, mục 2.2 (PDF)](https://www.cs.bilkent.edu.tr/~saksoy/courses/cs551-Spring2009/papers/kittler98_classcomb.pdf) trình bày cơ sở của quy tắc cộng. [Ting và Witten, *Issues in Stacked Generalization* (PDF)](https://arxiv.org/pdf/1105.5466) nghiên cứu việc dùng đầu ra theo lớp của các bộ phân loại để học cách kết hợp. Mức cải thiện phụ thuộc vào dữ liệu cụ thể.

**Cách thử.** [ensemble.py](../training/local-fit/ensemble.py) giữ nguyên cấu hình từng bộ phân loại đã chọn trên train. Với mỗi cặp train, thu đầu ra ba lớp từ mô hình học trên các CV thuộc bốn phần khác. Sau khi áp dụng ngưỡng riêng của mỗi bộ và chuẩn hóa tổng về 1, mỗi cặp có chín giá trị. Chỉ dùng các giá trị và nhãn của 6.294 cặp train để chọn phương pháp.

| Cách phối hợp | Phép tính | Đúng khi chọn trên train |
| --- | --- | ---: |
| Trung bình đều | Tính trung bình ba giá trị của từng lớp rồi lấy lớp lớn nhất. | 4.390/6.294 (69,75%) |
| Trung bình có trọng số | Thử 231 bộ trọng số không âm có tổng bằng 1, bước 0,05. Chọn 15% Logistic Regression, 80% Random Forest, 5% XGBoost. | 4.424/6.294 (70,29%) |
| Stacking | Dùng Logistic Regression tầng hai với chín đầu vào. Dự đoán luân phiên theo nhóm CV khi chọn phương pháp, sau đó học tầng hai trên toàn bộ đầu ra ngoài phần học. | 4.389/6.294 (69,73%) |

Các kết quả vòng chọn dùng cho lựa chọn cấu hình, có thể lạc quan. Mô hình tầng hai dùng lại bảng dự đoán ngoài phần học của các mô hình cơ sở. Đây chưa phải kiểm tra chéo lồng nhau đầy đủ. Trước khi đo validation, phương án được chọn trong ba cách kết hợp là **trung bình có trọng số**.

### 9.2. Có nên kết hợp TF-IDF với phân tích ngữ nghĩa tiềm ẩn?

Trực tiếp đếm từ chung có thể bỏ sót những cách viết khác nhau của một nội dung. [Deerwester và cộng sự, *Indexing by Latent Semantic Analysis* (PDF)](https://www.cs.jhu.edu/~jason/600.665/deerwester.pdf) mô tả cách xấp xỉ ma trận từ và tài liệu bằng phân rã giá trị kỳ dị (SVD). Thí nghiệm này dùng phương pháp đó với Logistic Regression.

1. Giữ 15 đặc trưng số, TF-IDF CV, TF-IDF JD và phần giao như ở bước 9. Thay khối tương tác riêng của Logistic Regression vốn chỉ dùng các tọa độ từ nổi bật.
2. Trong mỗi lượt, học `TruncatedSVD` trên các văn bản phân biệt của phần học. Chiếu CV và JD vào cùng không gian và chuẩn hóa L2 từng vector. Thử 16, 32, 64 chiều và hai hệ số tỷ lệ 1, 3. Có thêm một đối chứng bỏ khối tương tác.
3. Với hai vector đã chiếu $a$ và $b$, thêm mọi tích $a_i b_j$. Điều này cho phép một nhóm từ của CV tương tác với nhóm từ khác của JD. [Airola và Pahikkala (PDF)](https://arxiv.org/pdf/1601.01507) trình bày nền tảng biểu diễn theo cặp và các cách tách dữ liệu. NexCV tính trực tiếp tích ngoài ở số chiều nhỏ và dùng Logistic Regression.
4. [latent_fit.py](../training/local-fit/latent_fit.py) chọn 16 chiều, tạo 256 đặc trưng tương tác, hệ số 3, ngưỡng tương đối A/B/C bằng 1, 1,25 và 0,85. Khi hiệu chỉnh thêm theo tín hiệu đối sánh trên train, chỉ BM25 có hệ số khác 0 (0,025). Điểm vòng chọn là 4.433/6.294 (70,43%). Đối chứng bỏ khối tương tác trước hiệu chỉnh đạt 67,89%.

### 9.3. Kết quả trên cùng 1.693 cặp validation

Giữ cách tính ở mục 8 để đối chiếu với các lần đo cũ. Cột cuối đếm những cặp thực tế mang nhãn A nhưng được dự đoán là C. Có thể xem toàn bộ ma trận và kết quả khi chỉ tính CV hợp lệ trong [số liệu kết hợp](../evaluation/local-fit/ensemble.json) và [số liệu LSA](../evaluation/local-fit/latent-fit.json).

| Phương pháp | Đúng | Accuracy | Macro-F1 | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| XGBoost v3 hiện hành | 1.062 | 62,73% | 0,5976 | 43,88% | 67,22% | 153 |
| **Logistic Regression gốc** | **1.074** | **63,44%** | **0,6068** | **45,48%** | 67,93% | 148 |
| Trung bình đều | 1.068 | 63,08% | 0,5971 | 41,76% | 66,98% | 147 |
| Trung bình có trọng số | 1.060 | 62,61% | 0,5857 | 36,70% | 67,22% | 152 |
| Stacking | 1.062 | 62,73% | 0,5888 | 41,22% | 59,62% | **115** |
| Logistic Regression + LSA | 1.067 | 63,02% | 0,6013 | 44,15% | **68,88%** | 152 |

**Những đánh đổi cần trình bày.**

- Trung bình đều sửa được 51 cặp v3 dự đoán sai nhưng làm sai 45 cặp v3 từng đúng. Lợi ròng 6 cặp, tương đương 0,35 điểm phần trăm. Số cặp B nhận đúng giảm từ 165 xuống 157.
- Tổ hợp có trọng số đã chọn trên train đúng ít hơn v3 hai cặp. Stacking giảm số lỗi A thành C từ 153 xuống 115, đồng thời giảm số cặp C nhận đúng từ 283 xuống 251.
- Logistic Regression + LSA tăng số cặp C đúng từ 283 lên 290 so với v3. Kết quả tổng thể hơn v3 5 cặp và thấp hơn Logistic Regression gốc 7 cặp.
- Nếu chỉ tính 1.661 cặp qua bộ lọc, Logistic Regression gốc đạt 64,12%, trung bình đều 63,76%, Logistic Regression + LSA 63,70% và v3 63,40%.

**Độ chắc chắn.** Một CV xuất hiện nhiều lần với các tin khác nhau. Để ước lượng mức dao động, [lấy mẫu lại theo cụm (cluster bootstrap)](https://pmc.ncbi.nlm.nih.gov/articles/PMC7148287/) với 122 nhóm CV, chọn có hoàn lại, giữ chung các cặp của cùng CV và dùng cùng mẫu cho hai phương pháp. Sau 10.000 lượt với seed 42, khoảng phân vị 95% cho chênh lệch accuracy so với v3 là từ −0,89 đến +1,51 điểm phần trăm cho trung bình đều và từ −2,14 đến +2,68 cho LSA. Cả hai khoảng đều chứa 0. Phép đo này chỉ phản ánh việc thay đổi mẫu CV, chưa phản ánh đầy đủ ảnh hưởng của các JD lặp lại hoặc việc huấn luyện lại.

Tập validation đã được xem trong các đợt phát triển trước. Những so sánh mới này mang tính thăm dò. [Cawley và Talbot (PDF)](https://jmlr.org/papers/volume11/cawley10a/cawley10a.pdf) phân tích nguy cơ đánh giá quá lạc quan nếu tiếp tục chọn cấu hình theo một tập điểm đã quan sát.


### 9.4. Điều gì xảy ra với một tin tuyển dụng chưa từng được học?

Đây là phép thử sát với tình huống một doanh nghiệp vừa đăng JD mới và nhận CV mới. [unseen_jobs.py](../training/local-fit/unseen_jobs.py) giữ nguyên 122 CV validation và 1.693 cặp cần dự đoán. Hàm băm SHA-256 trên JD đã chuẩn hóa chia các tin thành năm nhóm. Tất cả bản sao của cùng một JD sau chuẩn hóa có cùng nhóm.

Trong lượt $i$, loại khỏi train mọi cặp chứa JD thuộc nhóm $i$. Học lại thống kê, từ vựng, bộ chuẩn hóa, mô hình và cơ sở SVD tương ứng trên phần còn lại. Mỗi lượt còn 4.641 đến 5.407 cặp học. Cùng bộ tham số vừa học được dùng cho hai phần kiểm tra.

- **Tin mới.** Dự đoán các cặp validation có JD thuộc nhóm $i$. Sau năm lượt, cả 1.693 cặp đều có CV và JD vắng mặt trong dữ liệu dùng để khớp mô hình của lượt đó.
- **Đối chứng.** Dự đoán nhóm JD kế tiếp theo vòng tròn. Sau năm lượt, cùng 1.693 cặp được dự đoán đúng một lần nữa, trong đó 1.690 cặp có JD từng xuất hiện khi học. Nhờ vậy có thể quan sát tác động của việc thiếu tin quen thuộc khi cả hai phép đo đều giảm dữ liệu huấn luyện.

Thí nghiệm giữ cố định các siêu tham số từng chọn trên tập train ban đầu. Không dùng lại tầng phân loại của stacking hoặc trọng số bỏ phiếu đã học trên các tin bị giữ lại. Đây là phép kiểm tra độ nhạy của cấu hình hiện tại. Một bộ kiểm thử hoàn toàn mới vẫn cần thiết để xác nhận kết quả sau khi lựa chọn phương pháp.

| Phương pháp | Accuracy đối chứng | Accuracy tin mới | Macro-F1 tin mới | Recall B tin mới | Recall C tin mới |
| --- | ---: | ---: | ---: | ---: | ---: |
| Luôn chọn A | 52,92% | 52,92% | 0,2307 | 0% | 0% |
| XGBoost theo cấu hình v3 | 63,73% | 50,74% | 0,3821 | 21,81% | 16,39% |
| Logistic Regression | 63,50% | 50,74% | 0,3966 | 25,00% | 18,76% |
| Random Forest | 61,49% | 50,50% | 0,3258 | 8,24% | 12,83% |
| Trung bình đều | 63,50% | 51,21% | 0,3746 | 17,02% | 17,10% |
| Logistic Regression + LSA | 63,85% | 48,26% | 0,4041 | 30,59% | 23,75% |

**Điểm đáng chú ý nhất trong [kết quả tin mới](../evaluation/local-fit/unseen-jobs.json)** là XGBoost giảm từ 1.079 xuống 859 cặp đúng, chênh lệch 12,99 điểm phần trăm. Trong 421 cặp C, số nhận đúng giảm từ 283 xuống 69. Có 283 cặp C bị xếp thành A và 69 cặp bị xếp thành B. Không phương pháp nào trong bảng vượt quy tắc luôn chọn A về accuracy trên tin mới. Quy tắc đó cũng bỏ sót toàn bộ B và C, nên không hữu ích cho việc tìm hồ sơ có tiềm năng.

Bản XGBoost đang chạy trong ứng dụng vẫn là bản học trên 6.294 cặp. Con số 50,74% thuộc về các lần học lại để kiểm tra tin mới. Phép tách theo chuỗi đã chuẩn hóa cũng chưa loại được mọi JD viết lại gần giống nhau.

### 9.5. Bỏ thông tin riêng của JD có cải thiện được không?

Để kiểm tra giả thuyết hệ thống phụ thuộc vào những tin đã gặp, [ablation.py](../training/local-fit/ablation.py) lần lượt bỏ từng nhóm đặc trưng của Logistic Regression và học lại trên đúng các phần dữ liệu. Giữ cố định hệ số tỷ lệ của các khối còn lại, độ điều chuẩn và ngưỡng. Phép thử chỉ dùng JD loại luôn hiệu chỉnh BM25 để đầu vào bộ phân loại không chứa tín hiệu đối chiếu từ CV. Bộ lọc tài liệu vẫn áp dụng chung.

| Đầu vào Logistic Regression | Accuracy ban đầu | Accuracy tin mới | Recall C tin mới |
| --- | ---: | ---: | ---: |
| Đầy đủ | 63,44% | 50,74% | 18,76% |
| Bỏ vector TF-IDF riêng của JD, giữ đặc trưng chung và tương tác | 60,60% | 48,97% | 27,79% |
| Bỏ cả hai vector riêng, giữ đặc trưng chung và tương tác | 59,18% | 49,08% | 26,37% |
| Chỉ giữ 15 đặc trưng số và vector phần giao | 55,46% | 48,91% | 30,17% |
| Chỉ giữ vector TF-IDF của JD, dùng làm đối chứng | 54,64% | 51,21% | 2,85% |

[Xem ma trận nhầm lẫn từng lần bỏ đặc trưng](../evaluation/local-fit/ablation.json). Bỏ vector JD riêng giúp nhận thêm 38 cặp C trên tin mới, đồng thời giảm tổng số cặp đúng 30. Đối chứng chỉ đọc JD có thể đạt 54,64% trên phép chia ban đầu dù không đối chiếu nội dung ứng viên. Vì vậy cần đo cả mức phân biệt ứng viên trong cùng một tin và khả năng xử lý tin mới.

### 9.6. Khuyến nghị từ kết quả trước khi triển khai v4

**Giữ nguyên XGBoost v3 trong ứng dụng.** Trong các cấu hình ở mục 9.3, Logistic Regression gốc có accuracy và macro-F1 cao nhất. So với v3, nó sửa 123 dự đoán sai nhưng phát sinh 111 lỗi mới. Mức tăng 0,71 điểm phần trăm có khoảng phân vị 95% theo CV từ −1,58 đến +2,83 điểm phần trăm. Chưa có bằng chứng ổn định để thay mô hình đang triển khai hoặc tăng chi phí vận hành bằng cách chạy cả ba bộ phân loại cho từng lần tải CV.

Ba đề xuất sau dẫn đến lộ trình ở mục 10. [Kết quả thực hiện](#ket-qua-v4) được ghi riêng để tránh nhầm kết quả đối chứng với kết quả của v4.

1. **Ưu tiên bộ kiểm thử có tin mới.** Thu thập và gán nhãn độc lập cho cặp CV–JD chưa dùng khi học hoặc chọn cấu hình. Với mỗi JD, lấy nhiều CV thuộc cả ba nhóm. Ghi riêng ngôn ngữ CV và JD để đo tình huống CV tiếng Anh, JD tiếng Việt. Giữ lại văn bản chuẩn cùng PDF gốc để phân biệt lỗi đọc tệp với lỗi phân loại.
2. **Đối chiếu từng yêu cầu có bằng chứng.** Với tin Node.js trong ví dụ, tách riêng “ít nhất 2 năm Node.js”, “hiểu MongoDB” và “ưu tiên NestJS”. Dùng regex, từ điển bí danh, ngữ cảnh từng công việc và hợp khoảng thời gian. Chỉ tính số tháng liên quan khi có bằng chứng gắn kỹ năng với công việc đó. Ghi “chưa đủ thông tin” khi không xác định được thời gian. Không suy ra số năm dùng Node.js từ tổng số năm làm phần mềm. Cách phân rã này có thể tham khảo [nghiên cứu ứng dụng MIRRA của UC Berkeley](https://www.ischool.berkeley.edu/projects/2025/mirra-matching-intelligence-resume-role-alignment). Phương án cho NexCV tận dụng các luật cục bộ, không cần đưa LLM vào luồng chấm.
3. **Đo ảnh hưởng của từng thay đổi.** Thêm lần lượt độ phủ yêu cầu bắt buộc, yêu cầu ưu tiên và số tháng có bằng chứng vào bộ đặc trưng. So sánh với cùng XGBoost và Logistic Regression trên các nhóm CV và JD tách biệt. Báo cáo accuracy, macro-F1, recall B/C, số lỗi A thành C và tỷ lệ PDF bị từ chối. Với mục tiêu xếp hạng hồ sơ theo tin, kiểm tra thêm trong cùng một JD có bao nhiêu lần CV nhãn C được xếp cao hơn B và A.

### 9.7. Tái lập thí nghiệm

Cài môi trường theo [hướng dẫn huấn luyện cục bộ](../training/local-fit/README.md). Các lệnh sau chạy từ thư mục gốc, đọc `fit.jsonl` đúng SHA-256, chặn `fetch` khi kiểm tra bộ chấm và ghi số liệu vào `evaluation/reports/local-fit/`. Các lệnh này không ghi đè `fit-v3.json`. Chỉ cần chạy khi muốn tái lập kết quả học máy. Để thuyết trình bằng một CV, dùng lệnh ở [mục 6](#vi-du).

```bash
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/ensemble.py
"$PY" training/local-fit/latent_fit.py
"$PY" training/local-fit/unseen_jobs.py
"$PY" training/local-fit/ablation.py
```

Kết quả đối chiếu cố định nằm trong [evaluation/local-fit](../evaluation/local-fit/). Các tệp JSON báo cáo chỉ chứa cấu hình, thống kê tổng hợp và ma trận nhầm lẫn, không chứa nội dung CV hay JD. Để xác nhận tính nhất quán, mã kiểm tra tách nhóm CV, thứ tự nhãn, các ma trận đối chứng và sự trùng khớp dự đoán XGBoost của Python với bộ chấm TypeScript trong thí nghiệm kết hợp.


<a id="lo-trinh"></a>

## 10. Lộ trình cải tiến bộ chấm CV–JD

[Bản lộ trình trước khi viết mã tại commit eee1992](https://github.com/TehFine/CV_Project/blob/eee1992b64246b179484d5f48a4304c0fcffb6b9/docs/co-che-cham-diem-cv.md#lo-trinh) ghi lại v3 và cách đánh giá dự kiến. Bảng dưới cập nhật tiến độ sau khi [triển khai và kiểm thử v4 tại commit 2233bbb](https://github.com/TehFine/CV_Project/commit/2233bbb8dde555b04eec0cbdef4114abd22f5ff6). Các khoảng phần trăm là mục tiêu nghiên cứu. Việc hoàn thành một chức năng không tự chứng minh độ chính xác đã tăng.

| Giai đoạn | Mục tiêu accuracy | Việc đã thực hiện | Kết luận hiện tại |
| --- | --- | --- | --- |
| Mốc đối chứng v3 | Xác lập kết quả ban đầu | Đóng gói XGBoost, tách điểm chất lượng khỏi mức độ phù hợp. | 62,73% trên validation, 50,74% khi giữ riêng JD. Vẫn là cấu hình mặc định. |
| 1. Bằng chứng theo yêu cầu | 65–70% trên validation | Đã tích hợp v4 vào NestJS, lưu lịch sử và hiển thị giải thích trên React. Đã thử với PDF và đối chiếu Python với TypeScript. | **Đã triển khai, chưa đạt 65%.** V4 đạt 63,02%, macro-F1 0,6121. |
| 2. Khả năng khái quát | 70–75% trên validation, đo thêm tin mới | Đã đóng gói [v4.1](#giai-doan-2-v41), kiểm tra khi giữ riêng CV và JD, thử bỏ từng nhóm đặc trưng và chọn lại ngưỡng theo từng nhóm JD. | **Giai đoạn hiện tại, chưa đạt.** Đúng 1.079 cặp, thiếu 107 cặp để đạt 70%. |
| 3. Kiểm chứng độc lập | Kiểm tra khả năng vượt 75% trên bộ mới | Đã có công cụ kiểm tra trùng, khóa dữ liệu và so sánh PDF với bản chép tay. | **Tạm dừng tại giai đoạn 2.** Cần CV và JD mới cùng nhãn do người đánh giá xác lập. |

### 10.1. Vì sao ưu tiên thêm bằng chứng?

Trong 1.661 cặp qua bộ lọc, v3 dự đoán sai 608 cặp. Đối chiếu từng dòng dự đoán của Logistic Regression, Random Forest và XGBoost cho thấy cả ba cùng sai trên 428 cặp (70,39% số lỗi của v3). Bỏ phiếu đa số, ưu tiên XGBoost nếu cả ba khác nhau, sửa 47 cặp nhưng làm sai thêm 44 cặp. Do đó giai đoạn 1 tập trung vào thông tin đầu vào có thể giải thích và kiểm tra.

### 10.2. Bảy phương pháp đã áp dụng

| Phương pháp | Cách áp dụng cho cặp CV–JD |
| --- | --- |
| Thiết kế đặc trưng (Feature Engineering) | Biến từng yêu cầu và bằng chứng quan sát được thành các giá trị số. Tách trường hợp thiếu thông tin khỏi trường hợp có bằng chứng rõ ràng. |
| Quan hệ kỹ năng (Skill Ontology) | Phân biệt bí danh, kỹ năng liên quan và khớp trực tiếp. NestJS là tín hiệu liên quan đến Node.js. Không tự suy ra số năm làm Node.js từ việc có từ NestJS. |
| Đối sánh theo luật (Rule-based Matching) | Nhận biết yêu cầu bắt buộc, ưu tiên, lựa chọn thay thế và kỹ năng được liệt kê. Nêu lý do bằng tiếng Việt. |
| Đối sánh kinh nghiệm (Experience Matching) | Chỉ tính thời gian gắn được với kỹ năng, hợp các khoảng giao nhau và báo chưa đủ bằng chứng khi không xác định được. |
| Điều chuẩn (Regularization) | Hạn chế học thuộc các từ riêng của từng tin, đối chiếu cấu hình điều chuẩn mạnh và yếu. |
| Tối ưu siêu tham số (Hyperparameter Optimization) | Chọn cấu hình bằng dự đoán ngoài phần học trên 6.294 cặp train. Không dò tham số theo nhãn validation. |
| Kiểm tra chéo theo nhóm (Group Cross-Validation) | Giữ cùng CV trong một nhóm. Đo bổ sung trường hợp cả CV và JD đều chưa có ở lượt học tương ứng. |

**Tiêu chí quyết định.** Xét đồng thời accuracy, macro-F1, recall B/C, lỗi A thành C, số cặp bị từ chối và kết quả khi giữ riêng JD. Các ca tiếng Việt và tiếng Anh có đáp án quy tắc dùng để kiểm tra cách xử lý văn bản. Độ chính xác phân loại cần nhãn độc lập cho từng cặp CV–JD.

<a id="ket-qua-v4"></a>

## 11. V4 đã triển khai và kết quả kiểm chứng

**Điểm mới nhìn thấy được khi chấm một CV.** V3 cho biết có thấy Node.js trong CV hay không. V4 còn kiểm tra tin yêu cầu bao nhiêu tháng Node.js, CV nêu kỹ năng ở đâu và có thể gắn kỹ năng ấy với khoảng làm việc nào. Bộ luật trả lời từng yêu cầu. Bộ phân loại dùng các đặc trưng tổng hợp để dự đoán A, B hoặc C. Không có luật tự loại ứng viên khi thiếu một từ khóa.

### 11.1. Những bước thay đổi trong luồng PDF

| Bước trong sơ đồ | Thuật toán, phương pháp và công nghệ ở v4 |
| --- | --- |
| 1–2 và 4–7 | Giữ nguyên React, API NestJS, kiểm tra tệp, PDF.js, Naive Bayes, k-NN và bộ tính chất lượng theo nghề. Điểm `overall` vẫn độc lập với JD. |
| 3 | [Khóa tra cứu](../backend/src/cv-scoring/services/score-identity.ts) phân biệt v3 với v4, giữ ranh giới dòng và thứ tự yêu cầu có ý nghĩa cho v4. Năm và tháng chấm tham gia khóa v4 vì thời lượng công việc kết thúc bằng “hiện tại” có thể thay đổi. |
| 8 | [Tách JD](../backend/src/ai-engine/algorithms/fit-v4/requirements.ts) theo tiêu đề, mô tả, yêu cầu và thẻ. Chuẩn hóa Unicode, xử lý một số tiêu đề bị dính khi đọc PDF, tìm cụm kỹ năng dài nhất bằng từ điển và biểu thức chính quy. Chỉ có chức danh vẫn chưa đủ để chấm độ phù hợp. |
| 9 | [Đối chiếu bằng chứng](../backend/src/ai-engine/algorithms/fit-v4/evidence.ts) rồi [tạo thêm 32 đặc trưng](../backend/src/ai-engine/algorithms/fit-v4/features.ts). Vẫn giữ TF-IDF, BM25 và các đặc trưng từ vựng của v3. |
| 10 | [Bộ suy luận TypeScript](../backend/src/ai-engine/algorithms/local-fit.ts) dùng cơ sở SVD, hệ số Logistic Regression và ngưỡng từ [fit-v4.json](../backend/src/ai-engine/algorithms/fit-v4.json). Kết quả gồm nhãn, điểm và trọng số ba lớp. |
| 11 | [Mẫu câu tiếng Việt](../backend/src/ai-engine/algorithms/fit-v4/explanation.ts) diễn giải từng yêu cầu. [Hệ chuyên gia](../backend/src/ai-engine/algorithms/expert-system.service.ts) đưa tối đa hai yêu cầu bắt buộc còn cần xác minh vào nhận xét và gợi ý phỏng vấn. |
| 12 | MongoDB lưu kết quả kèm phiên bản. [Giao diện React](../frontend/src/components/ScoreExplanation.jsx) cho mở riêng phần đối chiếu từng yêu cầu, cách tính độ phù hợp và cách tính chất lượng CV. |

**Phân loại yêu cầu.** Các dòng trong trường `requirements` mặc định là bắt buộc. Cụm “ưu tiên”, “là lợi thế”, “preferred” hoặc “nice to have” có thể đổi mức ưu tiên. Các từ trong chức danh, thẻ và phần mô tả chung chỉ được ghi nhận là có nhắc đến nếu thiếu dấu hiệu mạnh hơn. Một nhóm “Python hoặc Java” cần một phương án. Cùng một kỹ năng xuất hiện lặp ở mô tả và thẻ được gộp lại. Node.js và NodeJS là bí danh. NestJS chỉ cho thấy liên quan đến Node.js theo bảng quan hệ một chiều do dự án xây dựng.

**Tính kinh nghiệm.** Ưu tiên thời lượng ứng viên ghi trực tiếp cho kỹ năng. Nếu thiếu, ghép các khoảng trong mục công việc có nhắc kỹ năng rồi tính độ dài hợp các khoảng theo tháng. Xét một CV dùng Node.js từ 01/2020 đến 07/2021 và từ 01/2021 đến 05/2022. Hai khoảng dài 18 và 16 tháng, giao nhau 6 tháng, nên hệ thống ghi nhận $18+16-6=28$ tháng. Nếu ứng viên nêu rõ chỉ dùng Node.js trong 6 tháng của công việc 5 năm, hệ thống lấy 6 tháng. Khoảng học đại học không tham gia tính thời gian này.

**Giới hạn của suy luận.** Một công việc có thể kéo dài hơn thời gian thực sự sử dụng một công nghệ. Các khoảng lấy từ công việc là ước tính. Từ điển cũng có thể bỏ sót kỹ năng chưa có bí danh, hiểu nhầm câu phủ định hoặc gán sai khi PDF làm mất ranh giới công việc. Người đánh giá nên kiểm tra lại với ứng viên.

| Trạng thái của `localFit.requirements[]` | Diễn giải |
| --- | --- |
| `direct` | Có kỹ năng trực tiếp trong CV, JD không đặt mốc thời gian cho kỹ năng này. |
| `met` | Thời lượng khai báo hoặc ước tính đạt mức tối thiểu. |
| `short` | Thời lượng quan sát được dưới mức tối thiểu. |
| `unknown` | Có kỹ năng trực tiếp nhưng chưa xác định được thời lượng. |
| `related` | Mới thấy kỹ năng liên quan. Không cộng thời gian của kỹ năng đó cho yêu cầu gốc. |
| `missing` | Chưa thấy bằng chứng trong CV. Ứng viên vẫn có thể có kinh nghiệm thực tế. |

`skillCoverage` ở v4 là tỷ lệ nhóm yêu cầu có kỹ năng được nêu trực tiếp. Tỷ lệ này tính cả `short` và `unknown`. Với yêu cầu bắt buộc, đặc trưng `evidencedRequired` chỉ tính `direct` và `met`. Khi không tìm thấy nhóm yêu cầu nào, API trả `skillCoverage=null`. Bộ phân loại vẫn có thể dùng tín hiệu từ vựng nếu có JD.

<a id="huan-luyen-v4"></a>

### 11.2. Học từ dữ liệu và chọn bộ phân loại

[Chương trình Python](../training/local-fit/v4.py) chỉ đọc 6.294 cặp train khi chọn cấu hình. Mã [trích xuất TypeScript](../training/local-fit/v4-features.ts) nhận văn bản, chỉ số cặp và ngày tham chiếu 01/12/2026. Mã này không nhận nhãn. Khi chạy ứng dụng, công việc đang tiếp diễn được tính đến tháng chấm thực tế.

- **Độ phủ trên train.** Trong 349 JD, bộ luật nhận diện kỹ năng ở 345 tin, yêu cầu bắt buộc ở 225 tin, yêu cầu ưu tiên ở 176 tin và thời lượng theo kỹ năng ở 103 tin. Một JD có thể thuộc nhiều nhóm. Trong 521 CV, 492 CV có ít nhất một kỹ năng gắn với khoảng làm việc hoặc thời lượng tự khai. Các số này đo độ phủ. Bộ dữ liệu chỉ gán nhãn phù hợp cho cả cặp nên chưa xác nhận độ đúng của từng thông tin trích xuất.
- **18 đặc trưng về yêu cầu và kinh nghiệm.** Gồm số lượng, tỷ lệ có bằng chứng trực tiếp hoặc liên quan, mức độ khớp theo ưu tiên, vị trí tìm thấy bằng chứng và các tỷ lệ về thời gian. Với từng yêu cầu có mốc tối thiểu, tỷ lệ thời gian đạt được bị chặn trên ở 1. Các cờ riêng phân biệt chưa rõ thời gian và thời gian ngắn hơn yêu cầu.
- **14 đặc trưng về nghề.** Đếm cụm từ của 12 nhóm nghề trong CV và JD, tăng trọng số phần mở đầu, lấy `log(1+x)` rồi chuẩn hóa L2. Nhân từng cặp tọa độ tương ứng để có 12 giá trị. Hai giá trị còn lại là cosine và cờ trùng nhóm nghề có trọng số lớn nhất. Cùng nghề không tự xác nhận một kỹ năng.
- **Tương tác CV–JD.** Riêng nhánh Logistic Regression dùng TruncatedSVD như [thí nghiệm LSA ở mục 9](#thu-nghiem). Từ 64 thành phần tính trên mỗi phần học, giữ 16 thành phần đầu. Chiếu riêng CV và JD, chuẩn hóa từng vector rồi lấy tích ngoài để có 256 đặc trưng. Tổng chiều của mô hình đã chọn là $15+32+3\times5\,457+16^2=16\,674$.

**Chọn siêu tham số.** Chia 5 phần bằng `StratifiedGroupKFold`, seed 42, giữ cùng CV trong cùng phần. Mỗi lượt học lại từ vựng, IDF, chuẩn hóa và cơ sở SVD từ phần học. So sánh 18 cấu hình Logistic Regression với điều chuẩn L2 và 2 cấu hình XGBoost. Ngưỡng B và C được tìm trên các dự đoán ngoài phần học, trong khoảng 0,60–1,50 bước 0,05. Ưu tiên số dự đoán đúng, dùng macro-F1 để phân định cấu hình đồng hạng.

| Cấu hình tốt nhất theo từng họ | Đúng / 6.294 ngoài phần học | Accuracy | Macro-F1 | Ngưỡng A, B, C |
| --- | ---: | ---: | ---: | --- |
| **Logistic Regression, C = 1** | **4.431** | **70,40%** | **0,6930** | 1 · 0,95 · 0,60 |
| XGBoost, sâu 5, 350 vòng, hệ số L2 bằng 2 | 4.410 | 70,07% | 0,6857 | 1 · 1,05 · 0,60 |

V4 đóng gói Logistic Regression theo kết quả trên. Hệ số nhân các nhóm đầu vào trước khi học lần lượt là 0,1 cho 15 đặc trưng cũ, 0,18 cho 32 đặc trưng mới, 1 cho CV, 2 cho JD, 1 cho phần giao và 3 cho tích ngoài. Mã xuất đã gộp các hệ số này vào trọng số nên NestJS không nhân lần thứ hai. Giá trị 0,18 điều chỉnh thang đo khi áp dụng L2, không có nghĩa kỹ năng chiếm 18% điểm cuối.

Với mỗi lớp $k$, hồi quy tính $m_k=b_k+w_k^\top x$. Dùng công thức $u_k,q_k$ và điểm của bước 10 với ngưỡng v4. Trên chính 6.294 cặp dùng để học lại bộ cuối, accuracy là 87,08%. Khoảng cách với 70,40% ở vòng chọn và 63,02% trên validation cho thấy điểm trên các cặp đã học lạc quan hơn đáng kể. Mỗi lần tải CV chỉ chạy suy luận bằng TypeScript.

<a id="vi-du-v4"></a>

### 11.3. Cùng một PDF, vì sao v4 trả 19 điểm phù hợp?

Dùng [resume.pdf](../backend/test/fixtures/resume.pdf) và [tin Node.js Backend Developer](../evaluation/fixtures/node-job.ts) ở mục 6. [Bài kiểm tra chạy bằng Node.js](../evaluation/scripts/verify-local-v4.ts) đọc PDF trực tiếp. Kiểm tra qua trình duyệt cũng đã gửi tệp tới `POST /api/cv-scoring/candidate-score`, nhận kết quả rồi dùng lại bản lưu trong MongoDB. Có thể đối chiếu với [đầu ra JSON của ví dụ](../evaluation/local-fit/v4-examples.json).

| Yêu cầu nhận diện được | Dữ kiện từ CV | Kết luận của hệ luật |
| --- | --- | --- |
| Node.js ít nhất 2 năm, bắt buộc | Có Node.js trong danh sách kỹ năng. Mục việc làm 2020–2025 không gắn Node.js với công việc. | `unknown`. Hỏi lại số tháng, không cộng cả 5 năm. |
| MongoDB, bắt buộc | Chưa tìm thấy MongoDB trong phần văn bản đã đọc. | `missing`. Cần xác minh thêm. |
| NestJS, ưu tiên | Có trong danh sách kỹ năng. | `direct`. Không dùng NestJS để suy ra 24 tháng Node.js. |
| API, được nhắc trong mô tả | Chưa nhận diện được cụm tương ứng. | `missing`. Không nâng thành yêu cầu bắt buộc. |

CV nêu trực tiếp kỹ năng trong **2/4** yêu cầu. Cả hai yêu cầu bắt buộc vẫn cần xác minh. `overall` giữ nguyên **70/100, hạng B**, cả khi chấm chung, chỉ có chức danh hoặc có đủ nội dung JD. Khi có JD, v3 trả **36/100**, v4 trả **19/100**, cả hai chọn nhãn A. Hai số này được tạo từ các bộ phân loại và ngưỡng khác nhau.

Trong `scoringMetadata.localFit.classWeights`, v4 trả $q_A=0{,}677529$, $q_B=0{,}268460$, $q_C=0{,}054011$ sau hiệu chỉnh và chuẩn hóa. Nhãn A đứng đầu. Điểm được tính như sau.

$$
\operatorname{round}(0\times0{,}677529+50\times0{,}268460+100\times0{,}054011)
=\operatorname{round}(18{,}8241)=19.
$$

Các dòng bằng chứng giúp kiểm tra thông tin trong CV và JD. Không thể kết luận riêng việc chưa thấy MongoDB đã làm mất một số điểm cố định. Hệ số của bộ phân loại còn tác động lên từ vựng, tín hiệu nghề và các tương tác. Ví dụ này kiểm chứng được cách tính, chưa có nhãn của chuyên gia tuyển dụng để kết luận nhãn A đúng.

![Kết quả chấm PDF mẫu trên ứng dụng v4 với bằng chứng, ba trọng số và hai điểm tách biệt](../evaluation/local-fit/demo-v4.png)

### 11.4. Độ chính xác trên dữ liệu có nhãn

**Cách đọc phép đo.** Tập validation có 122 CV và 312 JD. Có 1.690/1.693 cặp chứa JD đã xuất hiện trên train. Đây là văn bản CV–JD có sẵn, chưa kiểm tra lỗi đọc PDF trên 1.693 cặp. Bộ lọc từ chối 32 cặp thuộc 2 CV. API không trả nhãn cho những lượt đó. Để đối chiếu với mục 8, bảng chính giữ quy ước cũ tính 32 cặp này là A. Trong 32 cặp có 9 A, 16 B và 7 C.

| Phương pháp | Đúng / 1.693 | Accuracy | Macro-F1 | Recall A | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V3 mặc định, XGBoost | 1.062 | 62,73% | 0,5976 | 68,53% | 43,88% | 67,22% | 153 |
| **V4 tích hợp, Logistic Regression** | **1.067** | **63,02%** | **0,6121** | 63,62% | **51,06%** | **72,45%** | 169 |
| Đối chứng XGBoost với đặc trưng v4 | 1.079 | 63,73% | 0,6082 | 68,64% | 43,88% | 71,02% | 163 |

Cấu hình XGBoost đối chứng có accuracy validation cao nhất trong bảng. So với v3, nó sửa 90 dự đoán sai, làm sai thêm 73 cặp và tăng ròng 17 cặp. Khoảng phân vị 95% theo CV của chênh lệch accuracy từ −0,43 đến +2,35 điểm phần trăm. Khi quyết định bộ phân loại của v4, Logistic Regression đã đứng đầu trên train. Chọn lại theo bảng validation sẽ đưa thông tin từ tập đánh giá vào quyết định chọn mô hình. [Bộ số liệu chi tiết](../evaluation/local-fit/v4-results.json) lưu cả 20 cấu hình và các ma trận nhầm lẫn.

| Nhãn gốc | V4 dự đoán A | V4 dự đoán B | V4 dự đoán C | Thay đổi số đúng so với v3 |
| --- | ---: | ---: | ---: | ---: |
| A, 896 cặp | 570 | 157 | 169 | −44 |
| B, 376 cặp | 139 | 192 | 45 | +27 |
| C, 421 cặp | 102 | 14 | 305 | +22 |

V4 sửa được 149 dự đoán sai của v3 và làm sai thêm 144 cặp. Tăng ròng **5 cặp**, tương đương **0,30 điểm phần trăm** khi lấy tỷ lệ trước làm tròn. Lấy mẫu lại 10.000 lần theo 122 nhóm CV, mỗi lần giữ nguyên mọi cặp của CV được lấy, cho khoảng phân vị 95% từ **−2,18 đến +2,79 điểm phần trăm**. Khoảng này chứa 0. Chưa đủ bằng chứng rằng accuracy tăng ổn định.

| Cách chọn mẫu | V3 | V4 | Ý nghĩa |
| --- | ---: | ---: | --- |
| Tất cả 1.693 cặp, từ chối tính A | 1.062 · 62,73% | 1.067 · 63,02% | So với báo cáo cũ |
| Chỉ 1.661 cặp qua bộ lọc | 1.053 · 63,40% | 1.058 · 63,70% | Đúng trong các cặp có thể nhận kết quả |
| Đưa thẳng 1.693 cặp vào bộ phân loại | 1.067 · 63,02% | 1.082 · 63,91% | Bỏ qua bước kiểm tra CV hợp lệ |

**So sánh trong cùng một JD.** Chỉ xét cặp đã qua bộ lọc. Với từng tin, lấy mọi cách ghép một CV nhãn C với một CV nhãn A hoặc B. Tính số lần điểm C lớn hơn đối phương, giữ các lần hòa trong mẫu số. Tin có nhiều cách ghép đóng góp nhiều hơn.

| Phép so sánh | Số JD | V3 | V4 |
| --- | ---: | ---: | ---: |
| C cao hơn A | 91 | 1.058/1.615 (65,51%) | 1.080/1.615 (66,87%) |
| C cao hơn B | 45 | 200/336 (59,52%) | 199/336 (59,23%) |

**Đối chiếu lịch sử trên 128 cặp.** Đây là tập con tại mục 8, có 2 cặp bị từ chối. Cùng quy ước của bảng chính, v3 đúng 81/128 (63,28%) và v4 đúng 75/128 (58,59%). Dự đoán đã lưu của checkpoint 1.850 đúng 91/128 trên CPU và 92/128 trên T4. Lần kiểm tra này chỉ đọc tệp dự đoán cũ qua [dataset.py](../training/local-fit/dataset.py), không chạy Qwen. Không suy rộng tỷ lệ trên 128 cặp sang toàn bộ validation.

<a id="tin-moi-v4"></a>

### 11.5. Giai đoạn 2 phát hiện giới hạn nào của v4?

**Thử bỏ từng nhóm đặc trưng.** Mỗi dòng dùng lại đúng cách chia, ngưỡng, cấu hình Logistic Regression và trọng số theo nhóm của v4. [Mã kiểm chứng](../training/local-fit/evaluate_v4.py) đặt các cột tương ứng bằng 0 sau chuẩn hóa rồi học lại các hệ số trên train. Nhóm thời gian và nhóm ưu tiên đều có tỷ lệ bắt buộc đã đủ bằng chứng. Các nhóm giao nhau nên không cộng dồn mức thay đổi.

| Cấu hình thử trên 1.693 cặp | Đúng | Accuracy | Macro-F1 | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V4 đủ đặc trưng | 1.067 | 63,02% | 0,6121 | 51,06% | 72,45% | 169 |
| Bỏ toàn bộ 32 đặc trưng mới | 1.067 | 63,02% | 0,6120 | 50,53% | 73,63% | 178 |
| Bỏ 14 đặc trưng về nghề | 1.067 | 63,02% | 0,6123 | 50,80% | 73,40% | 175 |
| Bỏ 18 đặc trưng đối chiếu yêu cầu | 1.071 | 63,26% | 0,6146 | 51,33% | 72,92% | 169 |
| Bỏ 6 đặc trưng liên quan mốc thời gian | 1.067 | 63,02% | 0,6118 | 50,53% | 72,92% | 169 |
| Bỏ 5 đặc trưng liên quan mức ưu tiên | 1.064 | 62,85% | 0,6108 | 51,33% | 72,21% | 171 |

**Kết luận về đóng góp.** Bỏ cả 32 đặc trưng mới không đổi số cặp đúng, nhưng tăng 9 lỗi A thành C. Bỏ riêng 18 đặc trưng đối chiếu yêu cầu còn cho thêm 4 cặp đúng. Không nên quy toàn bộ mức tăng so với v3 cho bộ luật mới vì v4 cũng đổi bộ phân loại và cách biểu diễn tương tác. Lợi ích kiểm chứng được của bộ luật là chỉ rõ từng bằng chứng và nội dung cần hỏi lại.

**Khi doanh nghiệp đăng tin mới.** Dùng lại năm nhóm JD của mục 9.4, học lại mỗi lần trên 4.641–5.407 cặp. Cùng 1.693 cặp được dự đoán một lần trong trường hợp JD bị giữ riêng và một lần trong đối chứng luân phiên. Với v4, số đúng giảm từ 1.071 xuống 819 cặp. Để kiểm tra liệu nguyên nhân có liên quan đến cách chọn tham số, dự án chạy thêm [kiểm tra chéo lồng nhau](../training/local-fit/transfer_v4.py).

1. Với mỗi nhóm JD ngoài, bỏ toàn bộ cặp chứa JD nhóm đó khỏi cả bước học lẫn bước chọn tham số. CV validation luôn nằm ngoài train.
2. Trong phần train còn lại, băm CV và JD thành ba nhóm riêng cho mỗi phía. Với mỗi trong chín tổ hợp, chỉ học trên cặp không chứa CV **và** không chứa JD thuộc hai nhóm đang giữ lại. Dự đoán các cặp thuộc giao của hai nhóm. Mọi cặp trong phần train này có đúng một dự đoán ngoài phần học.
3. So sánh 10 cấu hình Logistic Regression gồm hai mức điều chuẩn và năm cách phân bổ hệ số cho vector CV, JD và tương tác. Chọn cấu hình và ngưỡng bằng chín phần trên, học lại rồi mới dự đoán các cặp validation của nhóm JD ngoài. Lặp cho cả năm nhóm. Chạy thêm một lần chọn trên toàn bộ train để đo trên validation ban đầu.

| Phương pháp | Accuracy trên JD giữ riêng | Macro-F1 | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: |
| Luôn đoán A | 52,92% | 0,2307 | 0,00% | 0,00% | 0 |
| V3 học lại | 50,74% | 0,3821 | 21,81% | 16,39% | 77 |
| V4 học lại | 48,38% | 0,4241 | 34,84% | 29,69% | 130 |
| Đối chứng XGBoost với đặc trưng v4 | 49,79% | 0,3948 | 22,61% | 22,33% | 120 |
| Logistic Regression chọn bằng kiểm tra chéo lồng nhau | 50,03% | 0,3830 | 15,16% | 25,65% | 142 |

Ba cấu hình v3, v4 và XGBoost đối chứng giữ siêu tham số đã chọn trước trên train ban đầu. XGBoost đối chứng giảm từ 1.081 cặp đúng trong đối chứng luân phiên xuống 843 khi giữ riêng JD. Dòng cuối chọn lại tham số riêng trong từng lượt, chặt hơn về cách tách tin. Cả hai cách vẫn dùng cùng nguồn dữ liệu đã nghiên cứu nhiều lần.

**Hiệu quả của điều chuẩn.** [Kết quả vòng lồng nhau](../evaluation/local-fit/transfer-v4.json) chọn $C=0{,}1$ thay cho $C=1$ ở cả năm lượt, tăng mức phạt L2. Khi giữ riêng JD, mô hình đúng 847 cặp, tăng 28 cặp so với v4. Khoảng phân vị 95% của thay đổi accuracy theo CV từ −0,72 đến +3,76 điểm phần trăm. Số cặp B nhận đúng giảm từ 131 xuống 57. Trên validation ban đầu, cấu hình chọn trên toàn bộ train đúng 1.057 cặp (62,43%), macro-F1 0,5863. Cấu hình thử này chưa được bật trong ứng dụng.

**Quyết định ở mốc v4.** Giữ v3 mặc định và cung cấp v4 để kiểm tra bằng chứng. Chưa có cơ sở công bố mức 65–70% hay 70–75% cho độ chính xác. Khi gặp tin mới, cần đặc biệt kiểm tra lại dự đoán bằng thông tin trong hồ sơ. Quy tắc luôn đoán A có thể có accuracy cao nhờ phân bố nhãn nhưng không tìm được ứng viên thuộc B hoặc C.

### 11.6. Kiểm thử và tái lập

| Phép kiểm tra | Kết quả |
| --- | --- |
| [Đối chiếu Python và TypeScript](../training/local-fit/check-v4.ts) | Khớp nhãn và điểm làm tròn trên 7.987/7.987 cặp. Cổng kiểm tra CV và điểm chất lượng của v3 và v4 trùng trên 1.693/1.693 cặp validation. Không có cuộc gọi `fetch`. |
| [Kiểm thử hệ thống](../backend/test/cv-scoring.e2e-spec.ts) | Tải PDF qua API, lưu MongoDB, tách lịch sử theo phiên bản, trả lại kết quả cũ khi đầu vào không đổi. Bộ kiểm thử chấm điểm đạt 126/126. |
| [Đối chiếu hai ngôn ngữ](../evaluation/scripts/verify-local-v4.ts) | 6 ca CV kết hợp lần lượt với JD tiếng Việt và tiếng Anh. Đúng 12/12 trạng thái và thời lượng kỳ vọng. Đây là ca kiểm thử được thiết kế trước, không dùng để tính accuracy A/B/C. |
| [40 trường hợp mô phỏng](../evaluation/local-fit/v4-examples.json) | Cả 40 giữ nguyên chất lượng CV. Trong 8 nghề, v4 cho CV đủ kỹ năng cao hơn CV bớt kỹ năng ở 7 nghề, v3 ở 4 nghề. Ngoại lệ v4 thuộc an toàn thông tin, 64 so với 65 điểm. Cả hai xếp CV đúng nghề cao hơn CV trái nghề ở 8/8 nghề. |

Từ thư mục gốc, cài các gói Node.js theo [README](../README.md) rồi chạy một trong các lệnh kiểm tra hoặc mở ứng dụng. Hai lệnh đầu không cần MongoDB. Lệnh cuối khởi tạo MongoDB tạm và dừng khi nhấn Ctrl+C.

```bash
backend/node_modules/.bin/ts-node -P backend/tsconfig.json evaluation/scripts/verify-local-v3.ts
backend/node_modules/.bin/ts-node -P backend/tsconfig.json evaluation/scripts/verify-local-v4.ts
SCORING_VERSION=v4 AI_SIDECAR_ENABLED=false ./start-all.sh
```

[Hướng dẫn học lại trên CPU](../training/local-fit/README.md#v4) mô tả cách tạo lại trọng số và ba tệp số liệu. Chạy thử một PDF chỉ cần trọng số đã đóng gói. Mọi phép đánh giá A/B/C trong mục này sử dụng các cặp văn bản có nhãn hoặc dự đoán lịch sử đã có sẵn.

<a id="giai-doan-2-v41"></a>

### 11.7. Giai đoạn 2 · Cải thiện trên tin mới với v4.1

**Quyết định ngày 19/12/2026.** V4.1 là bản thử nghiệm chạy được trong dự án. V3 vẫn là mặc định. Mốc 70% cần ít nhất 1.186/1.693 cặp đúng. V4.1 còn thiếu **107 cặp**. Chưa chuyển sang giai đoạn 3.

#### Thay đổi khi nhận một CV

Giữ nguyên quy trình đọc PDF, kiểm tra CV, chấm chất lượng và đối chiếu từng yêu cầu ở mục 11.1. Thay đổi tập trung ở bước 9 và 10. [Bộ chấm](../backend/src/ai-engine/algorithms/local-fit.ts) sử dụng [trọng số đã học](../backend/src/ai-engine/algorithms/fit-v4.1.json) trong Node.js, không gọi LLM hay API bên ngoài.

1. **Đo mức độ quen thuộc của tin.** [Mã TypeScript](../backend/src/ai-engine/algorithms/local-fit-v41.ts) tính cosine lớn nhất $s$ giữa vector TF-IDF của JD và 349 vector JD train, chuẩn hóa trên từ vựng đã học. Tỷ trọng XGBoost là $r=\max(0,2s-1)^2$, lưu ở `localFit.contextWeight`. Ví dụ $s=0{,}8$ cho $r=0{,}36$. Đây là độ tương đồng giữa các tin, không phải độ phù hợp của ứng viên.
2. **Tin ít tương tự.** Từ các đặc trưng v4, bổ sung [20 nhóm nghề Việt–Anh](../backend/src/ai-engine/algorithms/occupation-profile.ts), ưu tiên cụm nghề gần mốc kinh nghiệm trong CV và phần mở đầu JD. Tạo thêm 1.040 tọa độ tương tác giữa nhóm nghề và chủ đề SVD của hai văn bản. Hồi quy logistic thứ nhất ước lượng mức phù hợp chung B hoặc C. Hồi quy thứ hai chỉ học trên B/C để phân biệt C trong nhóm này. Trong từng hồi quy, mỗi cặp nhận trọng số tỷ lệ nghịch với căn bậc hai số lần CV xuất hiện trong phần học, sau đó chuẩn hóa về trung bình 1.
3. **Tin tương tự.** Dùng cấu hình XGBoost đối chứng của mục 11.2 với 350 vòng, mỗi vòng ba cây sâu tối đa 5. Chia đầu ra ba lớp cho các ngưỡng 1, 1,05 và 0,60, rồi chuẩn hóa tổng thành 1 để có vector $X$.
4. **Kết hợp.** Với hai đầu ra tuyến tính $z_1,z_2$ của hồi quy, đặt $p=\sigma(z_1-0{,}30)$, $q=\sigma(z_2+0{,}40)$. Độ dịch đã gộp vào hệ số chặn khi xuất tệp. Khi $r=0$ chỉ tính hồi quy, khi $r=1$ chỉ tính XGBoost. Trường hợp trung gian tính cả hai.

$$
G=(1-p,\ p(1-q),\ pq),\qquad W=(1-r)G+rX.
$$

Chọn nhãn có trọng số lớn nhất trong $W$. Điểm phù hợp là $\operatorname{round}(50W_B+100W_C)$. Điểm chất lượng `overall` độc lập với phép tính này.

#### Quy trình kiểm chứng

[Chương trình học](../training/local-fit/v41.py) chỉ đọc 6.294 cặp train. Hồi quy giữ riêng đồng thời các nhóm CV và JD theo 25 tổ hợp, lặp với ba seed. Mỗi cặp có ba dự đoán ngoài phần học. 18.882 lượt dự đoán vẫn chỉ dựa trên 6.294 cặp. XGBoost chọn ngưỡng qua năm lượt giữ riêng CV. [Quy tắc chọn ngưỡng và lệnh tái lập](../training/local-fit/README.md#v41) nêu rõ ràng buộc với B, C và lỗi A thành C.

[Chương trình đánh giá](../training/local-fit/evaluate_v41.py) che nhãn ngoài phần học khi khớp mô hình. Mọi so sánh chính sử dụng **cùng 1.693 cặp**, giữ quy ước cũ tính 32 cặp bị bộ lọc từ chối là A. Trên ứng dụng, các cặp này không nhận nhãn. Bảng dưới phân biệt hai câu hỏi.

| Phép đo | Phiên bản | Đúng | Accuracy | Macro-F1 | Recall B | Recall C | A thành C |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Validation gốc | v3 | 1.062 | 62,73% | 0,5976 | 43,88% | 67,22% | 153 |
| Validation gốc | v4 | 1.067 | 63,02% | 0,6121 | 51,06% | 72,45% | 169 |
| Validation gốc | **v4.1** | **1.079** | **63,73%** | 0,6082 | 43,88% | 71,02% | 163 |
| Giữ riêng JD | v3 | 859 | 50,74% | 0,3821 | 21,81% | 16,39% | 77 |
| Giữ riêng JD | v4 | 819 | 48,38% | 0,4241 | 34,84% | 29,69% | 130 |
| Giữ riêng JD | **v4.1, ngưỡng cố định** | **879** | **51,92%** | 0,4106 | 20,21% | 26,37% | 114 |
| Giữ riêng JD | v4 hiệu chỉnh lồng nhau | 847 | 50,03% | 0,3830 | 15,16% | 25,65% | 142 |
| Giữ riêng JD | **v4.1 hiệu chỉnh lồng nhau** | **871** | **51,45%** | **0,4213** | **23,94%** | **28,50%** | **124** |
| Cả hai phép đo | Luôn dự đoán A | 896 | 52,92% | 0,2307 | 0,00% | 0,00% | 0 |

**Validation gốc.** 1.690 cặp có $r=1$ và 3 cặp có $r=0$. Số đúng bằng XGBoost đối chứng v4. So với v4, tăng 45 nhãn A đúng, giảm 27 nhãn B và 6 nhãn C đúng. Mức tăng ròng 12 cặp tương ứng 0,71 điểm phần trăm. Khoảng 95% khi lấy mẫu lại 10.000 lần theo CV là −1,52 đến +2,88 điểm phần trăm, còn chứa 0. Chỉ xét 1.661 cặp qua bộ lọc, v4.1 đúng 1.070 (64,42%). Bỏ qua bộ lọc, bộ phân loại đúng 1.097/1.693 (64,80%).

**Giữ riêng JD.** Phép đo cố định giữ ngưỡng học từ toàn bộ train rồi học lại trọng số sau khi loại nhóm JD ngoài. Trong 1.693 cặp, 1.429 dùng riêng hồi quy và 264 phối hợp hai thuật toán. V4.1 sửa 206 cặp và làm sai thêm 146 cặp so với v4. Chênh lệch +3,54 điểm phần trăm có khoảng 95% theo CV từ +0,92 đến +5,93 và theo JD từ +1,06 đến +6,05. Mức tăng chủ yếu đến từ A. Số B đúng giảm từ 131 xuống 76 và C từ 125 xuống 111.

**Hiệu chỉnh lồng nhau trên JD giữ riêng.** Trong mỗi lượt, cả nhóm JD đang kiểm tra được loại khỏi học và chọn ngưỡng, rồi chọn lại ngưỡng hồi quy và XGBoost bằng train còn lại. V4.1 đạt 871/1,693 (51,45%), macro-F1 0,4213, recall B 23,94%, recall C 28,50%. So với v4 cố định trong cùng phép chia, chênh lệch accuracy là +3,07 điểm phần trăm, khoảng 95% theo CV từ +0,30 đến +5,51 điểm và theo JD từ +0,61 đến +5,57 điểm. So với lần thử v4 lồng nhau đã báo cáo trước đó, số đúng tăng 24 cặp, từ 847 lên 871. Đây là so sánh mô tả vì không còn dự đoán từng cặp của phép thử cũ để tính khoảng tin cậy ghép cặp. Một trong năm lượt chọn ngưỡng chưa đạt đủ giới hạn recall và A thành C trên train. Accuracy vẫn thấp hơn mức 52,92% của quy tắc luôn dự đoán A, dù v4.1 nhận diện được một phần B và C.

**Kiểm tra từng thành phần trên JD giữ riêng, cùng ngưỡng cố định.** Dùng riêng XGBoost đúng 843 cặp, riêng hồi quy đúng 877, phối hợp đúng 879. Bỏ trọng số theo tần suất CV còn 867 cặp đúng. Bỏ tương tác nghề mới còn 877 cặp đúng và macro-F1 giảm từ 0,4106 xuống 0,3853. Các phép bỏ thành phần độc lập, không cộng dồn chênh lệch.

**Giới hạn kết luận.** Trên validation gốc, khoảng chênh lệch accuracy với v4 vẫn chứa 0. Khi giữ riêng JD, v4.1 lồng nhau tăng macro-F1 và recall B/C so với lượt v4 lồng nhau trước, nhưng accuracy vẫn thấp hơn quy tắc luôn dự đoán A. Dữ liệu này đã được dùng nhiều lần trong quá trình phát triển. Kết quả chưa xác nhận đạt mục tiêu giai đoạn 2 là 70–75%, nên giai đoạn 3 chưa bắt đầu. Xem [ma trận nhầm lẫn, các lần chia và khoảng ước lượng](../evaluation/local-fit/v4.1-results.json).

#### Kiểm thử trên ứng dụng

[Ví dụ PDF](../evaluation/local-fit/v4.1-examples.json) trả 70/100 cho chất lượng CV và 16/100, nhãn A cho tin Node.js Backend Developer. Tỷ trọng XGBoost bằng 0. Chưa có nhãn chuyên gia xác nhận kết quả của PDF mẫu. Ảnh dưới chụp ứng dụng React chạy cục bộ, gửi PDF đến NestJS và lưu MongoDB tạm. Đã kiểm tra ở chiều rộng 1.320 và 390 pixel, lần thứ hai dùng lại kết quả đã lưu.

![Giao diện NexCV cục bộ hiển thị điểm, bằng chứng và cách tính của v4.1](../evaluation/local-fit/demo-v4.1.png)

```bash
SCORING_VERSION=v4.1 AI_SIDECAR_ENABLED=false ./start-all.sh
```

<a id="kiem-chung-doc-lap"></a>

## 12. Giai đoạn 3 cần dữ liệu gì để xác nhận?

**Chưa có kết quả độc lập.** Kho dữ liệu hiện có 7.987 cặp văn bản đã dùng cho phát triển, PDF mẫu và các ca kiểm thử kỹ thuật. Dự án chưa có bộ PDF tiếng Việt và tiếng Anh mới, ghép với JD tiếng Việt mới và được người đánh giá độc lập gán nhãn. Mức trên 75% vẫn là câu hỏi nghiên cứu.

[Công cụ kiểm chứng độc lập](../evaluation/scripts/independent-v4.ts) đã được triển khai để dùng khi có bộ dữ liệu này. Chuẩn bị các cặp có nhãn A/B/C do người đánh giá xác lập trước khi xem dự đoán. Nên có nhiều CV cho mỗi tin, đủ ba lớp và cả hai ngôn ngữ CV. Giữ bản chép tay để có thể chấm cùng một JD hai lần, một lần từ PDF và một lần từ văn bản chuẩn.

1. **Trước khi xem điểm**, dùng `freeze`. Công cụ kiểm tra nội dung CV và JD đã chuẩn hóa với cả train lẫn validation của `fit.jsonl`, từ chối cặp lặp trong bộ mới và ghi mã băm SHA-256 của danh sách cùng tệp đầu vào. Công cụ phát hiện trùng văn bản theo chuẩn hóa, không nhận biết chắc chắn các bản diễn đạt lại.
2. **Khi chấm**, dùng `evaluate`. Công cụ kiểm tra lại mã băm trước khi chạy v3 và v4 trên CPU. Mỗi bản có số liệu riêng cho CV tiếng Việt, CV tiếng Anh, luồng PDF và bản chép tay nếu có. Công cụ ghi riêng các PDF không đọc được. Với PDF này cần bản chép tay để kiểm tra trùng dữ liệu.
3. **Khi báo cáo**, công bố số cặp, số lượt bị từ chối, tỷ lệ đúng trong số lượt được chấm, tỷ lệ đúng trên toàn bộ đầu vào, macro-F1, recall từng lớp và ma trận nhầm lẫn. Nếu một lớp không có mẫu được chấm, công cụ để trống macro-F1 ở nhóm đó. Tránh chọn lại trọng số hoặc ngưỡng bằng kết quả này.

Đã thử công cụ bằng dữ liệu mô phỏng, bao gồm PDF trắng, trùng cặp, trùng JD với dữ liệu cũ và thay tệp sau khi khóa. Các kiểm tra đều phát hiện được tình huống tương ứng. Mã băm giúp phát hiện thay đổi, không chứng minh nguồn gốc nhãn. Xem [định dạng và lệnh chạy](../evaluation/local-fit/README.md#du-lieu-doc-lap).
