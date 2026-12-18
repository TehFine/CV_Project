# Từ CV dạng PDF đến kết luận phù hợp với mô tả công việc

**NexCV · Môn Hệ thống thông minh · Phiên bản chạy mặc định v3**

[Trang dự án](../README.md) · [Cơ sở lý thuyết và bài báo gốc của v2](he-thong-thong-minh.md) · [Huấn luyện v3](../training/local-fit/README.md) · [Kết quả kiểm thử](../evaluation/local-fit/README.md)

[Sơ đồ 12 bước](#luong) · [Đọc PDF](#pdf) · [Chấm chất lượng](#chat-luong) · [Đối sánh JD](#doi-sanh) · [Nhận xét](#nhan-xet) · [Chạy ví dụ](#vi-du) · [ML và LLM](#mo-hinh) · [Độ chính xác](#do-chinh-xac) · [Thử nghiệm cải thiện](#thu-nghiem) · [Lộ trình và tiến độ](#lo-trinh)

> **Tiến độ ngày 18/12/2026.** Đã hoàn thành v3. Đang bắt đầu giai đoạn 1 của v4 với mục tiêu 65–70% accuracy. Kết quả v3 hiện là 62,73% trên validation và 50,74% khi học lại với JD được giữ riêng.

Khi một ứng viên tải CV lên để đối chiếu với mô tả công việc (JD), hệ thống trả lời ba câu hỏi riêng. Tài liệu có đủ dấu hiệu của một CV không? Nội dung CV đạt bao nhiêu điểm theo tiêu chí của nghề? Bằng chứng trong CV phù hợp đến đâu với yêu cầu của tin đang chọn?

**Hệ thống thể hiện khả năng suy luận ở đâu?** Các luật suy ra cấp độ từ chức danh, số năm và nội dung dự án. k-NN dùng các hồ sơ đã gán điểm để ước lượng chất lượng khi có mẫu đủ gần. XGBoost học từ các cặp CV–JD có nhãn để phân loại một cặp mới. Cuối cùng, hệ chuyên gia chọn nhận xét tiếng Việt theo các dữ kiện đã tìm thấy. Toàn bộ quy trình v3 chạy trên CPU, không cần LLM hay khóa API của dịch vụ AI.

| Kết quả | Đầu vào | Cách đọc trong phản hồi |
| --- | --- | --- |
| Tính hợp lệ | Tệp và văn bản CV | Nếu không đọc được hoặc không qua bộ lọc, API báo lỗi và dừng. |
| Chất lượng hồ sơ | CV và bộ tiêu chí nghề suy ra từ CV | `overall` là điểm 0–100. `grade` xếp từ A tốt nhất đến D yếu. |
| Độ phù hợp với tin | CV và JD có nội dung | `scoringMetadata.localFit.score` là điểm 0–100. `label` là A không phù hợp, B có tiềm năng phù hợp, C phù hợp. |
| Nhận xét tiếng Việt | Các kết quả trên, kỹ năng và luật suy luận | `review`, `level_assessment_reason`, `employer_insight` và các gợi ý. |

**Hai chữ A mang ý nghĩa khác nhau.** Hạng chất lượng A cho biết hồ sơ được chấm từ 80 điểm. Nhãn phù hợp A cho biết hệ thống dự đoán hồ sơ chưa phù hợp với tin đang xét. Một CV có thể đồng thời nhận cả hai. Điểm phù hợp cũng không cho biết xác suất được tuyển.

<a id="luong"></a>

## 1. Sơ đồ xử lý một yêu cầu

Luồng dưới đây dùng trang ứng viên với `VITE_USE_MOCK` tắt, `SCORING_VERSION=v3` và `AI_SIDECAR_ENABLED=false`. Mũi tên tách nhánh biểu diễn quan hệ phụ thuộc dữ liệu. [AiEngineService.analyzeCV](../backend/src/ai-engine/ai-engine.service.ts) thực thi các phép tính trong cùng tiến trình NestJS.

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

Ví dụ cho thấy ba đại lượng khác nhau ngay trên cùng một hồ sơ. Điểm 70 đo chất lượng, tỷ lệ 50% chỉ đo số kỹ năng nhận diện được và điểm 36 tổng hợp kết quả phân loại. Bản v3 chưa có bước kiểm chứng riêng rằng người viết CV đã sử dụng Node.js đủ hai năm. Ngưỡng số năm trong JD không tự trở thành điều kiện loại bắt buộc.


<a id="mo-hinh"></a>

## 7. Mô hình nào thực sự chạy và mô hình nào đã dùng để thử nghiệm?

**Học máy (ML)** gồm nhiều cách học quy luật từ dữ liệu. Học sâu dùng mạng nơ-ron nhiều lớp. Các mô hình ngôn ngữ lớn (LLM) như Qwen thuộc nhóm học sâu. Có trọng số hoặc tiêu tốn nhiều CPU chưa đủ để kết luận một chương trình dùng mạng nơ-ron hay LLM.

| Thành phần | Cách hoạt động và công nghệ | Vai trò trong dự án |
| --- | --- | --- |
| Luật, từ điển, Naive Bayes với bảng log đặt sẵn, k-NN | TypeScript, tra cứu, tính toán và đối chiếu mẫu | Chạy khi chấm v3. Một số trọng số do người phát triển đặt, một số điểm lấy từ mẫu gán sẵn. |
| TF-IDF, cosine, BM25 | Thống kê từ và truy hồi thông tin | Sinh đặc trưng khi có JD. Không cần mạng nơ-ron. |
| [Logistic Regression đa lớp, Jurafsky và Martin (PDF)](https://web.stanford.edu/~jurafsky/slp3/4.pdf) | Học hệ số tuyến tính cho từng lớp rồi dùng softmax. Không cần tầng ẩn. Python, scikit-learn. | Đối chứng khi huấn luyện ngoại tuyến. |
| [Random Forest, Breiman (PDF)](https://www.stat.berkeley.edu/~breiman/randomforest2001.pdf) | Nhiều cây học từ các mẫu lấy có hoàn lại và tập đặc trưng ngẫu nhiên. Gộp dự đoán của cây. Python, scikit-learn. | Đối chứng khi huấn luyện ngoại tuyến. |
| XGBoost | Học tuần tự ngưỡng chia, nhánh khi thiếu dữ liệu và giá trị lá. Python, `xgboost-cpu` để học. TypeScript đọc các cây trong JSON để dự đoán. | Bộ phân loại đang tích hợp ở v3, không dùng mạng nơ-ron. |
| MiniLM, BERT và Qwen | Mạng nơ-ron Transformer, Python, PyTorch, dịch vụ FastAPI tùy chọn | Dành cho luồng cũ khi bật cấu hình tương ứng. V3 bỏ qua cả ba. |

### 7.1. Ba mô hình ngôn ngữ có sẵn trong dự án

Tên cụ thể và phiên bản lưu ở [model_sources.py](../ai-sidecar/model_sources.py). Trong v1/v2, [HuggingFaceService](../backend/src/ai-engine/algorithms/huggingface.service.ts) có thể gửi văn bản đã trích xuất tới dịch vụ Python nội bộ.

| Mô hình và đường gọi | Phương pháp | Đầu ra và tác động |
| --- | --- | --- |
| `sentence-transformers/all-MiniLM-L6-v2` qua [`/analyze`](../ai-sidecar/main.py) | Chia đoạn, mã hóa thành vector ngữ nghĩa. Với từng đoạn JD, lấy cosine cao nhất với các đoạn CV, sau đó tính trung bình có trọng số theo số token. | Tín hiệu `semanticScore` hỗ trợ điểm tổng khi có dữ liệu thích hợp. |
| `yashpwr/resume-ner-bert-v2` qua [`/analyze`](../ai-sidecar/main.py) | BERT phân loại token để nhận diện thực thể (NER), kết hợp bí danh và dò cụm từ trong CV. | Kỹ năng nhận diện được và `skillMatchScore` khi có yêu cầu để so sánh. |
| `Qwen/Qwen2.5-1.5B-Instruct` với [adapter bước 1.850](../ai-sidecar/checkpoints/fit-1850) qua [`/fit`](../ai-sidecar/fit_classifier.py) | LLM đã được tinh chỉnh bằng LoRA. Đầu vào theo mẫu hội thoại, tối đa 1.536 token. Đọc điểm dự đoán tại vị trí cuối cho ba lựa chọn A, B, C. | Nhãn riêng trong `scoringMetadata.fit`. Không cộng vào `overall` và không viết đoạn `review`. |

Ở v2, khi đủ cả hai tín hiệu, [blendScore](../backend/src/ai-engine/scoring/scoring-calculator.ts) kết hợp 70% điểm cơ sở, 15% ngữ nghĩa và 15% kỹ năng. Nếu chỉ có ngữ nghĩa, tỷ lệ là 80/20. Nếu chỉ có khớp kỹ năng, tỷ lệ là 85/15. Nếu thiếu cả hai, điểm cơ sở chiếm 100%. Việc đặt `AI_FIT_ENABLED=false` chỉ tắt Qwen trong luồng này. Một LLM có thể chạy trên máy cục bộ mà không cần khóa API thương mại.

Ở v3, [nhánh điều phối](../backend/src/ai-engine/ai-engine.service.ts) bỏ qua các cuộc gọi Python ngay cả khi các cờ mô hình được bật. Có thể kiểm tra `scoringVersion="v3"`, `semanticStatus="skipped"`, `nerStatus="skipped"`, `confidence.huggingFace=null` và sự vắng mặt của `scoringMetadata.fit`. Khi có JD hợp lệ, `scoringMetadata.localFit.method` ghi `XGBoost`. JWT đăng nhập chỉ phục vụ phân quyền trong ứng dụng.

### 7.2. Khi nào thuật toán học, khi nào thuật toán dự đoán?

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

## 8. Độ chính xác hiện có và giới hạn của phép đo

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

### 9.6. Khuyến nghị cho dự án

**Giữ nguyên XGBoost v3 trong ứng dụng.** Trong các cấu hình đã đo trên validation ban đầu, Logistic Regression gốc có accuracy và macro-F1 cao nhất. So với v3, nó sửa 123 dự đoán sai nhưng phát sinh 111 lỗi mới. Mức tăng 0,71 điểm phần trăm có khoảng phân vị 95% theo CV từ −1,58 đến +2,83 điểm phần trăm. Chưa có bằng chứng ổn định để thay mô hình đang triển khai hoặc tăng chi phí vận hành bằng cách chạy cả ba bộ phân loại cho từng lần tải CV.

Ba việc dưới đây là **đề xuất cho lần cải tiến tiếp theo**. Kết quả ở trên chưa chứng minh mức tăng của các đề xuất này.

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

**Mốc trước khi triển khai v4.** Dự án đã hoàn thành bản v3 và đang bắt đầu giai đoạn 1. V3 tách chất lượng CV và độ phù hợp, chạy trên CPU bằng XGBoost cùng hệ luật. Chưa đạt mốc 65% trên 1.693 cặp validation. Các tỷ lệ trong cột mục tiêu là giả thuyết nghiên cứu. Chỉ ghi đạt khi có phép đo tương ứng.

| Giai đoạn | Mục tiêu accuracy | Công việc và cách kiểm chứng | Trạng thái trước triển khai |
| --- | --- | --- | --- |
| Mốc đối chứng v3 | Xác lập kết quả ban đầu | XGBoost đạt 62,73%, macro-F1 0,5976. Logistic Regression đạt 63,44%. XGBoost học lại khi giữ riêng JD đạt 50,74%. | Hoàn thành |
| 1. Bổ sung bằng chứng theo yêu cầu | 65–70% trên validation hiện có | Xây dựng v4 kết hợp hệ chuyên gia với học máy. Đối chiếu từng kỹ năng, yêu cầu bắt buộc, ưu tiên và kinh nghiệm có thời gian cụ thể. Giữ nguyên điểm chất lượng CV. | Đang bắt đầu |
| 2. Tối ưu khả năng khái quát | 70–75% trên validation, kiểm tra thêm tin mới | So sánh mô hình với cùng cách chia nhóm, điều chuẩn để giảm học quá khớp, tìm siêu tham số trên train. Đo riêng các nhóm B và C, kiểm tra hiệu quả khi bỏ từng nhóm đặc trưng. | Chưa xác nhận |
| 3. Kiểm chứng độc lập | Kiểm tra khả năng vượt 75% trên tập mới | Tách riêng cả CV và JD, dùng nhãn do người đánh giá độc lập xác lập. Bao gồm PDF gốc, CV tiếng Việt và tiếng Anh, JD tiếng Việt. Khóa bộ kiểm thử trước khi chọn phiên bản cuối. | Cần tập kiểm thử độc lập |

### 10.1. Vì sao ưu tiên thêm bằng chứng?

Trong 1.661 cặp qua bộ lọc, v3 dự đoán sai 608 cặp. Đối chiếu từng dòng dự đoán của Logistic Regression, Random Forest và XGBoost cho thấy cả ba cùng sai trên 428 cặp (70,39% số lỗi của v3). Bỏ phiếu đa số, ưu tiên XGBoost nếu cả ba khác nhau, sửa 47 cặp nhưng làm sai thêm 44 cặp. Do đó giai đoạn 1 tập trung vào thông tin đầu vào có thể giải thích và kiểm tra.

### 10.2. Những thay đổi dự kiến trong v4

| Phương pháp | Cách áp dụng cho cặp CV–JD |
| --- | --- |
| Thiết kế đặc trưng (Feature Engineering) | Biến từng yêu cầu và bằng chứng quan sát được thành các giá trị số. Tách trường hợp thiếu thông tin khỏi trường hợp có bằng chứng rõ ràng. |
| Quan hệ kỹ năng (Skill Ontology) | Phân biệt bí danh, kỹ năng liên quan và khớp trực tiếp. NestJS là tín hiệu liên quan đến Node.js. Không tự suy ra số năm làm Node.js từ việc có từ NestJS. |
| Đối sánh theo luật (Rule-based Matching) | Nhận biết yêu cầu bắt buộc, ưu tiên, lựa chọn thay thế và kỹ năng được liệt kê. Nêu lý do bằng tiếng Việt. |
| Đối sánh kinh nghiệm (Experience Matching) | Chỉ tính thời gian gắn được với kỹ năng, hợp các khoảng giao nhau và báo chưa đủ bằng chứng khi không xác định được. |
| Điều chuẩn (Regularization) | Hạn chế học thuộc các từ riêng của từng tin, đối chiếu cấu hình điều chuẩn mạnh và yếu. |
| Tối ưu siêu tham số (Hyperparameter Optimization) | Chọn cấu hình bằng dự đoán ngoài phần học trên 6.294 cặp train. Không dò tham số theo nhãn validation. |
| Kiểm tra chéo theo nhóm (Group Cross-Validation) | Giữ cùng CV trong một nhóm. Đo bổ sung trường hợp cả CV và JD đều chưa có ở lượt học tương ứng. |

**Điều kiện đánh giá.** Luôn ghi accuracy, macro-F1, recall B/C, số lỗi A thành C, số cặp bị từ chối và kết quả khi giữ riêng JD. Đối chiếu thêm các ca tiếng Việt và tiếng Anh có đáp án kiểm tra được. Nếu chưa đủ bằng chứng về lợi ích trên dữ liệu mới, giữ v3 làm cấu hình mặc định và cho phép chạy thử v4 riêng. Việc hoàn thành mã nguồn và việc đạt mục tiêu accuracy được báo cáo tách biệt.
