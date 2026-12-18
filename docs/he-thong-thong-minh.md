# Cơ sở lý thuyết và kiểm chứng hệ thống chấm CV NexCV

**Môn Hệ thống thông minh · Bộ chấm cục bộ v2 · Không dùng LLM hoặc khóa API**

[Trang dự án](../README.md) · [Mã kiểm chứng](../evaluation/scripts/verify-local.ts) · [Bộ đánh giá 40 CV](../evaluation/README.md) · [Tải các bài báo PDF](#tai-lieu)

> Bản mặc định hiện tại là [v3 với hai điểm độc lập](co-che-cham-diem-cv.md). Báo cáo v3 mô tả từng bước từ tải PDF đến nhận xét và nhãn phù hợp với JD. Các công thức và ví dụ dưới đây giữ nguyên v2 để làm đối chứng. [Xem cách học trọng số, chọn ngưỡng và so sánh ba thuật toán](../training/local-fit/README.md).

## 1. Bài toán và phạm vi

Một CV có thể không ghi cấp bậc, dùng nhiều cách viết cho cùng một kỹ năng hoặc liệt kê các công việc trùng thời gian. Hệ thống cần rút ra dữ kiện có thể kiểm tra, đối chiếu chúng với yêu cầu nghề và giải thích kết quả bằng tiếng Việt. Người đọc có thể chấm chung hoặc thêm mô tả công việc (JD) để đánh giá theo một vị trí.

**Điểm thể hiện khả năng suy luận** là hệ thống có thể đưa ra một kết luận chưa xuất hiện trong đầu vào. Ví dụ, khi CV ghi ba năm làm việc, microservices và system design, hai luật xếp cấp độ cùng khớp. Hệ thống chọn luật ưu tiên cao hơn, suy ra Senior và trả lý do. Thay đổi một dữ kiện có thể làm thay đổi kết luận.

| Thành phần | Biểu diễn trong NexCV | Vai trò |
| --- | --- | --- |
| Cơ sở tri thức | Từ điển nghề, bí danh kỹ năng, luật, trọng số, mẫu đã gán điểm | Lưu kiến thức và ví dụ để đối chiếu |
| Dữ kiện của hồ sơ | Kỹ năng, khoảng làm việc, dấu hiệu công nghệ, chức danh | Mô tả trường hợp đang xét |
| Bộ suy luận | Luật ưu tiên, phân loại xác suất và tìm láng giềng | Kiểm tra tài liệu, suy ra cấp độ và ước lượng điểm khi có mẫu gần |
| Bộ đối sánh | Vector TF‑IDF, cosine, độ phủ từ và yêu cầu | Đo phần nội dung khớp với JD |
| Bộ giải thích | Lý do của luật, thành phần điểm, mẫu câu tiếng Việt | Giúp người đọc kiểm tra quyết định và xác định thông tin còn thiếu |

Cấu hình kiểm chứng là `SCORING_VERSION=v2` và `AI_SIDECAR_ENABLED=false`. [Điều kiện bật phân loại](../backend/src/ai-engine/scoring/scoring.types.ts) và [điều kiện gọi dịch vụ Python](../backend/src/ai-engine/algorithms/huggingface.service.ts) chặn cả hai đường gọi mô hình. Chỉ tắt `AI_FIT_ENABLED` thì hai mô hình bổ sung cho điểm số vẫn có thể chạy. Ở cấu hình môn học, mã TypeScript xử lý toàn bộ phép chấm và nhận xét. Giao diện vẫn dùng API nội bộ của NestJS khi chạy ứng dụng.

[Các bài báo ở cuối tài liệu](#tai-lieu) cung cấp cơ sở khoa học và các thí nghiệm của tác giả trên bài toán riêng. Các phép đo về NexCV được chạy trực tiếp trong dự án. **Ngưỡng, trọng số và quy tắc nghề nghiệp là lựa chọn thiết kế của NexCV** và cần được đánh giá riêng trên dữ liệu tuyển dụng.

## 2. Luồng xử lý

```mermaid
flowchart TD
    A["Đọc CV và trích xuất văn bản"] --> B{"Qua bộ lọc Bayes và kiểm tra nội dung?"}
    B -->|Không| C["Trả lý do và dừng chấm"]
    B -->|Có| D["Xác định nghề, kỹ năng, kinh nghiệm và điểm từng tiêu chí"]
    D --> E{"Có nội dung JD, yêu cầu hoặc thẻ?"}
    E -->|Có| F["Tính điểm từ khóa nếu có tín hiệu hợp lệ"]
    E -->|Không| G["Bỏ tiêu chí từ khóa và tìm các mẫu gần"]
    F --> H["Tổng có trọng số theo nghề"]
    G --> I["Chuẩn hóa trọng số, kết hợp k-NN nếu đủ điều kiện"]
    H --> J["Làm tròn và xếp hạng A–D"]
    I --> J
    D --> K["Suy ra cấp độ theo luật và đánh giá dự án"]
    K --> L["Giải thích, điểm mạnh, mục cần bổ sung"]
    J --> L
```

Sơ đồ thể hiện các quan hệ phụ thuộc. Trong [`AiEngineService.analyzeCV`](../backend/src/ai-engine/ai-engine.service.ts), dịch vụ có thể tính trước ước lượng láng giềng. Công thức v2 chỉ đưa ước lượng này vào điểm khi thiếu JD. Một chức danh đơn lẻ giúp chọn nghề nhưng chưa đủ để bật nhánh JD.

## 3. Nền tảng thuật toán

### 3.1. Naive Bayes với đặc trưng văn bản nhị phân

**Câu hỏi.** Tệp này có đủ dấu hiệu của CV để chấm tiếp hay không?

[McCallum và Nigam, 1998](#r1) phân biệt mô hình sự kiện Bernoulli và đa thức cho văn bản. [Wang và Manning, 2012](#r2) nghiên cứu việc nhị phân hóa tần suất từ và dùng cụm hai từ. Naive Bayes giả định các đặc trưng độc lập có điều kiện khi biết lớp. Lấy log biến tích các xác suất thành tổng các logarit, thuận tiện khi xử lý nhiều dấu hiệu.

Trong [`NaiveBayesService`](../backend/src/ai-engine/algorithms/naive-bayes.service.ts), hai lớp là CV và tài liệu khác ($\mathrm{other}$). Gọi $F(d)$ là tập đặc trưng có mặt trong tài liệu $d$ và $w_{t,c}$ là trọng số log khai báo cho đặc trưng $t$ ở lớp $c$. Phép tính thực tế là

$$
s_c(d)=\log(0.5)+\sum_{t\in F(d)}w_{t,c},
\qquad
p_{\mathrm{CV}}=\frac{e^{s_{\mathrm{CV}}}}{e^{s_{\mathrm{CV}}}+e^{s_{\mathrm{other}}}}.
$$

- Văn bản dưới 100 ký tự sau khi bỏ khoảng trắng hai đầu bị loại ngay.
- Bộ lọc tách từ đơn và cụm hai từ, mỗi đặc trưng chỉ được cộng một lần. Chẳng hạn, `experience` tăng chênh lệch điểm log có lợi cho CV thêm 2,5. `invoice` làm chênh lệch giảm 4,0.
- Ngưỡng qua bộ lọc là 0,35. [Kiểm tra nội dung](../backend/src/cv-scoring/constants/knowledge-base.ts) tiếp tục tìm ít nhất hai trong ba mục kinh nghiệm, kỹ năng, học vấn hoặc bằng chứng nội dung thay thế.

**Giới hạn.** Mã dùng trọng số do người thiết kế đặt, chỉ cộng đặc trưng hiện diện và bỏ qua đặc trưng vắng mặt. Công thức Bernoulli đầy đủ còn có hạng tử cho đặc trưng vắng mặt. Vì vậy, nên mô tả đây là biến thể chấm theo log của Naive Bayes. Giá trị sau softmax chưa được hiệu chuẩn. Nếu không khớp từ nào, hai điểm bằng nhau và cho 0,5, nên bước kiểm tra nội dung rất quan trọng.

### 3.2. Biểu diễn tri thức và trích xuất dữ kiện

[Từ điển kỹ năng](../backend/src/cv-scoring/constants/skill-vocabulary.ts) và [cơ sở tri thức](../backend/src/cv-scoring/constants/knowledge-base.ts) biểu diễn tri thức bằng tập từ, ánh xạ bí danh, mẫu biểu thức chính quy và trọng số theo nghề.

1. **Chuẩn hóa kỹ năng.** Ưu tiên khớp tên đầy đủ dài nhất và dùng tập hợp để loại trùng. `Node.js`, `Node JS`, `node-js` và `nodejs` chỉ tạo một kỹ năng `nodejs`. Phần `js` trong `Node.js` không được tính thêm thành JavaScript.
2. **Tính kinh nghiệm.** [Thuật toán hợp khoảng thời gian](../backend/src/cv-scoring/constants/experience.ts) tách phần làm việc, đổi mốc sang tháng, sắp theo thời điểm bắt đầu rồi cộng phần chưa được tính. Hai khoảng 2020–2023 và 2022–2025 cho 5 năm. Sắp xếp $m$ khoảng tốn $O(m\log m)$, lượt quét sau đó tốn $O(m)$.
3. **Nhận diện nghề.** [`detectPrimaryRole`](../backend/src/ai-engine/algorithms/knn.service.ts) xét lần lượt chức danh tin, mô tả, ba dòng đầu CV và toàn CV. Khi chưa xác định được nghề, bộ xếp hạng dùng tỷ lệ trọng số kỹ năng khớp $r$ và hàm $1-e^{-5r}$. Hệ thống có thể gợi ý tối đa ba nghề, có xét nghề đã nhận diện.
4. **Chấm kỹ năng.** Cộng trọng số kỹ năng khớp, chia cho tổng trọng số nhóm cốt lõi có trọng số từ 2, chặn tỷ lệ ở 1 và áp dụng đường cong $1-e^{-6r}$. Đây là một quy tắc bão hòa do dự án chọn. Việc thêm kỹ năng sau khi đã khớp nhiều tiêu chí có tác động nhỏ dần.

Xếp hạng nghề và ước lượng điểm k‑NN cùng nằm trong `KnnService` nhưng sử dụng hai phép tính riêng. Các trọng số cho kỹ năng, kinh nghiệm, học vấn và chứng chỉ được áp dụng trên văn bản trích xuất. Nhóm trình bày xét cấu trúc và thông tin liên hệ, chưa phân tích hình ảnh của trang CV.

### 3.3. Hệ chuyên gia và suy diễn tiến một lượt

[Griesmer và cộng sự, 1984](#r3) mô tả chu trình nhận diện luật, xử lý xung đột và thực hiện hành động trong một hệ chuyên gia. [Rivest, 1987](#r4) định nghĩa danh sách quyết định có thứ tự, trong đó điều kiện đúng đầu tiên xác định đầu ra. Hai ý tưởng này giúp giải thích [`ExpertSystemService`](../backend/src/ai-engine/algorithms/expert-system.service.ts).

Mỗi luật có điều kiện, độ ưu tiên, kết luận, lý do và độ tin cậy quy ước. Hệ thống trích xuất tập dữ kiện $F$ từ CV, sắp 12 luật theo độ ưu tiên giảm dần và chọn

$$
i^*=\min\{i\mid C_i(F)=\mathrm{true}\}.
$$

Điều kiện $C_i$ thuộc luật thứ $i$ sau sắp xếp. Luật cuối luôn đúng và trả Junior với độ tin cậy 0,4 khi thiếu bằng chứng. Bộ luật do nhóm phát triển khai báo. Phương thức `runForwardChaining` dừng ngay khi tìm được luật phù hợp, nên cơ chế này là **suy diễn tiến một lượt theo danh sách quyết định**. Nó chưa lặp lại việc thêm kết luận vào bộ nhớ để kích hoạt luật mới.

| Luật rút gọn | Ưu tiên | Kết luận |
| --- | ---: | --- |
| Có chức danh Lead hoặc (có dấu hiệu quản lý nhóm và ít nhất 5 năm) | 100 | Lead |
| Có chức danh Senior và ít nhất 4 năm | 90 | Senior |
| Có microservices, system design và ít nhất 3 năm | 80 | Senior |
| Có ít nhất 3 năm và không ghi chức danh Senior hoặc Lead | 65 | Middle |
| Từ 1 đến dưới 3 năm, không có dấu hiệu chức danh Senior hoặc Middle | 45 | Junior |

**Ví dụ giải quyết xung đột giữa các luật.** Một CV giả lập ghi giai đoạn 2022–2025, microservices và system design. CV không chứa từ chỉ cấp bậc. Các luật ưu tiên 80, 65 và 1 cùng thỏa điều kiện. Luật 80 đứng trước nên hệ thống trả Senior. Bỏ riêng system design làm điều kiện 80 sai và luật 65 thắng. Số 80 là ưu tiên của luật, không cộng vào điểm CV.

Cấp độ, chất lượng dự án và điểm CV là các kết quả riêng. Chương trình đánh giá độ phức tạp dự án bằng các dấu hiệu công nghệ, thành tích định lượng và loại dự án. Sau khi có điểm, chương trình ghép lý do, kỹ năng thiếu và gợi ý theo mẫu câu tiếng Việt. Việc tạo nhận xét không cần mô hình sinh văn bản.

### 3.4. Hệ số Jaccard và hồi quy k‑NN có trọng số

[Jaccard, 1901](#r5) so sánh mức độ chung giữa các tập loài. [Cover và Hart, 1967](#r6) nghiên cứu phân loại theo láng giềng gần nhất. Trong NexCV, đầu ra cần ước lượng là một số điểm. [Jiang, 2019](#r7) trình bày định nghĩa hồi quy k‑NN bằng trung bình giá trị của các mẫu lân cận. NexCV điều chỉnh phép trung bình bằng cách đặt trọng số theo Jaccard.

Gọi $A$ là tập từ của CV đã chuẩn hóa, tách theo khoảng trắng và giữ từ có ít nhất ba ký tự. $B_i$ là tập từ khóa của mẫu cùng nghề thứ $i$. Hệ số tương đồng và điểm ước lượng là

$$
J_i=\frac{|A\cap B_i|}{|A\cup B_i|},
\qquad
\widehat S=\operatorname{round}\left(\frac{\sum_{i\in N}J_i y_i}{\sum_{i\in N}J_i}\right).
$$

[Kho tham chiếu](../backend/src/cv-scoring/constants/cv-training-samples.ts) gồm 14 mẫu gán điểm $y_i$ thuộc Mobile, Frontend, Backend và Fullstack. Tập $N$ giữ tối đa ba mẫu cùng nghề có Jaccard cao nhất và đạt ngưỡng 0,05. Tập rỗng trả về `null`. Kho này độc lập với dữ liệu huấn luyện mô hình ngôn ngữ.

**Phép thử có kiểm soát.** Để kích hoạt nhánh k‑NN, bài kiểm chứng bổ sung từ khóa của cả ba mẫu Backend vào CV giả lập. Đây là phép thử công thức trên dữ liệu được dựng chủ đích.

| Mẫu | Giao / hợp | Jaccard | Điểm tham chiếu |
| --- | ---: | ---: | ---: |
| `be_middle_01` | 9/52 | 0,1731 | 80 |
| `be_junior_01` | 7/51 | 0,1373 | 70 |
| `be_intern_01` | 5/52 | 0,0962 | 58 |

Kết quả là **71 điểm**. Chấm chung cho điểm theo nghề 78,9734. Kết hợp hai nguồn cho $0{,}8\times78{,}9734+0{,}2\times71=77{,}37872$, làm tròn thành **77/100**. Khi thêm JD cho chính CV này, `knnScore` trở thành `null`. Các giá trị $k=3$, 0,05 và tỷ lệ 80/20 là cấu hình riêng của dự án.

### 3.5. TF‑IDF, cosine và độ phủ từ của JD

[Spärck Jones, 1972](#r8) nghiên cứu quan hệ giữa độ đặc trưng của từ và tần suất trong tập tài liệu. [Salton, Wong và Yang, 1975](#r9) biểu diễn tài liệu trong không gian vector. [Salton và Buckley, 1988](#r10) so sánh các cách gán trọng số từ và trình bày phép đo cosine.

[`TfIdfService`](../backend/src/ai-engine/algorithms/tfidf.service.ts) chuyển chữ thường, lọc từ dừng tiếng Việt và tiếng Anh, giữ một số cụm kỹ thuật như `spring boot`. Tập tài liệu chỉ gồm CV và JD hiện tại, tức $N=2$. Với $n_{t,d}$ là số lần từ $t$ xuất hiện trong tài liệu $d$ và $df_t$ là số tài liệu chứa $t$, trọng số được làm trơn như sau.

$$
TF(t,d)=\frac{n_{t,d}}{\sum_u n_{u,d}},
\qquad IDF(t)=1+\ln\frac{N+1}{df_t+1},
\qquad v_{t,d}=TF(t,d)\,IDF(t).
$$

Gọi $v$ và $u$ là hai vector, $T_{JD}$ và $T_{CV}$ là hai tập từ phân biệt. Cosine đo hướng của hai vector. Độ phủ $C$ cho biết bao nhiêu phần từ trong JD xuất hiện ở CV. Độ phủ có hướng nên đổi vai trò của hai văn bản có thể làm đổi kết quả.

$$
\cos(v,u)=\frac{v\cdot u}{\lVert v\rVert_2\lVert u\rVert_2},
\qquad C=\frac{|T_{JD}\cap T_{CV}|}{|T_{JD}|}.
$$

Điểm văn bản $T$ bằng `round(100 × (0,6 × cosine + 0,4 × C))`. Phép thử Backend có cosine 0,13849, độ phủ 0,25 và cho **18/100**. IDF ở đây chỉ phản ánh hai văn bản đang so sánh. Hai cách diễn đạt tương đương nhưng khác từ có thể nhận điểm thấp.

### 3.6. BM25 và độ phủ yêu cầu tuyển dụng

[Robertson và cộng sự, TREC‑3](#r11) trình bày BM25 với cơ chế bão hòa tần suất từ và điều chỉnh theo độ dài văn bản. [`Bm25Service`](../backend/src/ai-engine/algorithms/bm25.service.ts) có **hai đầu ra khác nhau**.

**Điểm truy xuất thô `bm25Score`.** Ở đây $N$ là số tài liệu trong chỉ mục BM25 và $df_t$ là số tài liệu chứa từ $t$ trong chỉ mục đó. Gọi $f$ là tần suất từ truy vấn $t$ trong tài liệu $d$, $L$ là độ dài tài liệu và $\bar L$ là độ dài trung bình. Với $k_1=1{,}5$ và $b=0{,}75$, biến thể trong mã cộng các đóng góp sau cho từng từ truy vấn.

$$
\mathrm{BM25}(d,q)=\sum_{t\in q}\ln\left(1+\frac{N-df_t+0.5}{df_t+0.5}\right)
\frac{f(k_1+1)}{f+k_1(1-b+bL/\bar L)}.
$$

Trong luồng chấm một CV, chỉ mục BM25 chỉ có một tài liệu. Vì vậy $L/\bar L=1$ khi có từ trong CV. Trên ví dụ Backend, điểm thô khoảng 1,7261. [Bộ chấm v2](../backend/src/ai-engine/ai-engine.service.ts) giữ giá trị này ở bước tính trung gian và **không đưa nó vào tổng điểm**.

**Độ phủ yêu cầu `coverageScore`.** Đầu vào là danh sách yêu cầu và thẻ đã loại trùng. Kỹ năng có trong từ điển được so theo tên chuẩn. Với yêu cầu khác, tất cả từ còn lại sau khi lọc phải có trong CV. Một mục nhiều từ có trọng số 2, mục còn lại có trọng số 1. Gọi $r$ là tổng trọng số mục khớp chia tổng trọng số mọi mục. Nhóm phát triển chọn hàm bão hòa

$$
K=\operatorname{round}\left(100(1-e^{-4r})\right).
$$

Khi có cả hai tín hiệu, [`keywordScore`](../backend/src/ai-engine/scoring/scoring-calculator.ts) tính $S_{kw}=0{,}6K+0{,}4T$. Trong ví dụ, $K=59$ và $T=18$, nên **điểm từ khóa bằng 42,6/100**. Nếu chỉ tính được một tín hiệu thì dùng riêng tín hiệu đó. Nếu thiếu cả hai, bỏ tiêu chí từ khóa.

### 3.7. Tổng có trọng số và xếp hạng

Phương pháp cộng có trọng số (Simple Additive Weighting, SAW) quy các tiêu chí về thang đo so sánh được rồi cộng theo tầm quan trọng. [Limbong và cộng sự](#r12) trình bày một nghiên cứu ứng dụng phương pháp này trong đánh giá đa tiêu chí. NexCV dùng các điểm thành phần trên thang 0–100 và [trọng số theo nghề](../backend/src/ai-engine/scoring/scoring-weights.ts).

Với $I$ là tập tiêu chí có dữ liệu, $s_j$ là điểm thành phần và $w_j$ là trọng số, [bộ tổng hợp](../backend/src/ai-engine/scoring/scoring-calculator.ts) tính

$$
S_{\mathrm{role}}=\frac{\sum_{j\in I}w_j s_j}{\sum_{j\in I}w_j}.
$$

| Tiêu chí của vị trí Backend | Điểm thành phần | Trọng số | Đóng góp vào tổng |
| --- | ---: | ---: | ---: |
| Kỹ năng chuyên môn | 75,56 | 38% | 28,71 |
| Kinh nghiệm | 100 | 32% | 32,00 |
| Học vấn và chứng chỉ | 0 | 15% | 0,00 |
| Trình bày và kỹ năng mềm | 50 | 7% | 3,50 |
| Từ khóa | 42,60 | 8% | 3,41 |
| **Tổng** | | **100%** | **67,62** |

Bảng hiển thị hai chữ số thập phân. Bộ chấm dùng giá trị chưa làm tròn của từng nhóm. Điểm 0 của học vấn vẫn có trọng số. Nếu thiếu tiêu chí từ khóa, tổng trọng số còn lại là 92 và mẫu số cũng đổi thành 92.

- **Có JD hoặc thiếu mẫu gần** thì điểm cơ sở bằng $S_{\mathrm{role}}$.
- **Không có JD và có mẫu gần** thì điểm cơ sở bằng $0{,}8S_{\mathrm{role}}+0{,}2\widehat S$.
- **Tắt dịch vụ Python** thì điểm cơ sở có trọng số 100%. Điểm tổng được làm tròn thành số nguyên. [Bảng xếp hạng](../backend/src/ai-engine/scoring/scoring-grade.ts) quy định A từ 80, B từ 65, C từ 50, D dưới 50.

Trong ví dụ, **68/100 là hạng B**. Đây là điểm theo tiêu chí của hệ thống, không phải xác suất ứng viên sẽ làm việc tốt. Hạng B cũng khác với nhãn phân loại mức phù hợp của phần mở rộng.

## 4. Kiểm chứng bằng mã chạy được

### 4.1. Cách tái hiện

Từ thư mục gốc, dùng Node.js từ 22.13 và cài phụ thuộc backend một lần. Sau khi có các gói, hai phép thử bên dưới chạy cục bộ, không cần MongoDB, GPU, máy chủ Python hay tài khoản nhà cung cấp AI.

```bash
npm --prefix backend ci
backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/verify-local.ts
bash evaluation/run.sh --local
```

[Phép thử từng thuật toán](../evaluation/scripts/verify-local.ts) chủ động tắt dịch vụ Python và để cờ phân loại riêng ở trạng thái bật nhằm kiểm tra hiệu lực của cờ tổng. Chương trình chặn `globalThis.fetch`, đếm lần gọi và kiểm tra các điều kiện sau trên mọi kết quả hợp lệ.

- `weights` phải bằng `{ base: 1, semantic: 0, skillMatch: 0 }`.
- `scoringMetadata.fit` phải vắng mặt và `confidence.huggingFace` phải bằng `null`.
- Điểm cuối bằng điểm cơ sở đã làm tròn. Nhận xét tiếng Việt vẫn có nội dung.
- Tổng số lần gọi `fetch` bằng 0. Phép thử này giám sát đường HTTP mà dịch vụ AI đang sử dụng.

Để xem trên giao diện, làm theo [hướng dẫn cài đặt](../README.md) rồi chạy `AI_SIDECAR_ENABLED=false SCORING_VERSION=v2 ./start-all.sh`. Lần cài đặt đầu có thể cần Internet để tải gói và MongoDB.

### 4.2. Kết quả trên các tình huống có kiểm soát

**Suy luận cấp độ.** Giữ nguyên nghề và nội dung nền của CV, thay đổi ba dữ kiện. Cả 12 tổ hợp đều cho kết quả dự kiến theo luật. Cột đầu tiên sau số năm là trường hợp CV không đề cập dấu hiệu nào.

| Số năm làm việc | Không có dấu hiệu nào | Chỉ microservices | Chỉ system design | Có cả hai |
| ---: | --- | --- | --- | --- |
| 2 | Junior | Junior | Junior | Junior |
| 3 | Middle | Middle | Middle | Senior |
| 4 | Middle | Middle | Middle | Senior |

**Đối sánh công việc.** Dùng [CV PDF](../backend/test/fixtures/resume.pdf) và [CV DOCX](../backend/test/fixtures/resume.docx) có cùng nội dung, với ba mức thông tin từ [tin Node.js Backend Developer](../backend/src/seed.ts).

| Dữ liệu cung cấp | PDF | DOCX | Giải thích |
| --- | ---: | ---: | --- |
| Chấm chung | 70 | 70 | Bỏ từ khóa, không có láng giềng đạt ngưỡng |
| Chức danh và mô tả | 66 | 66 | Dùng điểm văn bản 17, chưa có danh sách yêu cầu và thẻ |
| Tin đầy đủ | 68 | 68 | Tính lại điểm văn bản với phần yêu cầu bổ sung, điểm từ khóa đạt 42,6 |

**Kiểm tra thứ tự điểm.** [Bộ đánh giá](../evaluation/scripts/benchmark.ts) tạo [40 CV giả lập](../evaluation/fixtures/cvs.ts) từ [8 tin](../evaluation/fixtures/jobs.json). Chế độ `--local` ghi kết quả vào `evaluation/reports/local.md` và `local.json`. Xem dòng `local`. Các dòng `oldLocal` và `oldFull` là số liệu lịch sử đã lưu.

| Phép đo | Kết quả | Ý nghĩa |
| --- | ---: | --- |
| Nhận diện nghề khi chỉ có CV | 40/40 | Nghề nhận diện trùng với nghề gán cho CV giả lập |
| Chọn bộ tiêu chí khi biết JD | 40/40 | Chọn đúng nghề của tin, kể cả khi hồ sơ trái nghề |
| CV đúng nghề có điểm cao hơn CV trái nghề | 8/8 cặp | Mỗi nghề có một cặp đối chứng |
| CV đủ kỹ năng có điểm cao hơn CV thiếu kỹ năng | 8/8 cặp | Kiểm tra chiều thay đổi của điểm khi bớt kỹ năng |

Ví dụ, ở nhóm Backend, ba hồ sơ đủ kỹ năng, thiếu kỹ năng và trái nghề lần lượt đạt 76, 61 và 36 điểm. Đây là bộ mẫu riêng, khác với CV PDF và DOCX ở bảng trên. Có thể đối chiếu thêm với [kết quả đã lưu](../evaluation/results.md).

### 4.3. Giới hạn của bằng chứng

- **Đúng luật và đúng thực tế là hai phép đo riêng.** Kết quả 12/12 cho thấy mã hoạt động theo luật đã đặt. Một CV chỉ liệt kê thuật ngữ cũng có thể kích hoạt luật. Cần nhãn cấp bậc do chuyên gia đánh giá độc lập để đo độ chính xác thực tế.
- **Bộ mẫu nhỏ và có cấu trúc rõ.** Nhiều CV giả lập ghi thẳng tên nghề. Kết quả 40/40 không cho phép suy ra độ chính xác trên hồ sơ mới. Kho k‑NN chỉ có 14 mẫu cho bốn nhóm nghề.
- **Sai lệch do cách viết.** Trong [bộ quy tắc học vấn](../backend/src/cv-scoring/constants/knowledge-base.ts), cùng CV mẫu ghi “Đại học Công nghệ” được 0/10 cho học vấn, còn ghi “Cử nhân” được 6/10. Cần kiểm tra thêm cách nhận dạng biên từ tiếng Việt. Điểm kinh nghiệm và học vấn còn chịu ảnh hưởng của danh sách công ty và trường được khai báo trước.
- **Đánh giá tiếp theo.** Tách hồ sơ theo ứng viên và tin tuyển dụng, nhờ người có chuyên môn chấm độc lập. Đo macro-F1 và ma trận nhầm lẫn cho cấp độ, sai số tuyệt đối trung bình cho điểm số và tỷ lệ xếp đúng thứ tự cho từng cặp hồ sơ. So sánh cùng một bộ mẫu khi bật và tắt k‑NN để đo phần đóng góp riêng của thuật toán.

## 5. Kết luận cho môn Hệ thống thông minh

NexCV kết hợp **tri thức khai báo**, **suy luận theo luật**, **phân loại xác suất** và **ước lượng từ ví dụ**. TF‑IDF, cosine và độ phủ cung cấp bằng chứng về sự tương đồng văn bản. Tổng có trọng số chuyển các bằng chứng thành điểm theo nghề. Giá trị của hệ thống nằm ở khả năng chỉ ra dữ kiện nào dẫn đến từng kết luận và cho phép người dùng kiểm tra lại. Bộ chấm cục bộ không tự cập nhật luật hoặc trọng số sau mỗi lần sử dụng.

<a name="tai-lieu"></a>

## 6. Bài báo gốc và vị trí đối chiếu

Các liên kết dưới đây mở trực tiếp tệp PDF. Số trang PDF tính từ trang đầu của tệp. Các công trình gồm bài báo nền tảng, nghiên cứu thực nghiệm và nghiên cứu ứng dụng. Ghi chú sau mỗi nguồn nêu phạm vi bằng chứng để tránh gán cho tác giả những lựa chọn riêng của dự án.

<a name="r1"></a>

**[1]** A. McCallum và K. Nigam (1998). *A Comparison of Event Models for Naive Bayes Text Classification*. AAAI Workshop on Learning for Text Categorization, tr. 41–48. [Tải PDF](https://cdn.aaai.org/Workshops/1998/WS-98-05/WS98-05-007.pdf)

Trang PDF 2–3 phân biệt mô hình Bernoulli và đa thức. Đối chiếu cách đếm đặc trưng vắng mặt và số lần lặp.

<a name="r2"></a>

**[2]** S. Wang và C. D. Manning (2012). *Baselines and Bigrams: Simple, Good Sentiment and Topic Classification*. ACL, tr. 90–94. [Tải PDF](https://aclanthology.org/P12-2018.pdf)

Trang PDF 1–2 trình bày đặc trưng nhị phân và cụm hai từ trong phân loại văn bản. Dữ liệu của bài báo thuộc các nhiệm vụ khác với lọc CV.

<a name="r3"></a>

**[3]** J. H. Griesmer và cộng sự (1984). *YES/MVS: A Continuous Real Time Expert System*. AAAI‑84. [Tải PDF](https://cdn.aaai.org/AAAI/1984/AAAI84-032.pdf)

Trang PDF 4 mô tả chu trình suy luận OPS5 và xử lý xung đột. NexCV chỉ thực hiện một lượt xét luật để chọn cấp độ.

<a name="r4"></a>

**[4]** R. L. Rivest (1987). *Learning Decision Lists*. Machine Learning, 2, tr. 229–246. [Tải PDF](https://people.csail.mit.edu/rivest/pubs/Riv87b.pdf)

Mục 2.6, trang PDF 6 định nghĩa quy tắc lấy phần tử đúng đầu tiên. NexCV áp dụng cấu trúc này cho nhiều cấp độ kinh nghiệm bằng các luật viết sẵn.

<a name="r5"></a>

**[5]** P. Jaccard (1901). *Étude comparative de la distribution florale dans une portion des Alpes et du Jura*. Bulletin de la Société Vaudoise des Sciences Naturelles, 37, tr. 547–579. [Tải PDF](https://upload.wikimedia.org/wikipedia/commons/e/e0/%C3%89tude_comparative_de_la_distribution_florale_dans_une_portion_des_Alpes_et_du_Jura.pdf)

Mục VI, tr. 563–565 của bản in, thảo luận tỷ lệ loài chung. NexCV áp dụng phép so sánh tập hợp cho từ khóa.

<a name="r6"></a>

**[6]** T. M. Cover và P. E. Hart (1967). *Nearest Neighbor Pattern Classification*. IEEE Transactions on Information Theory, 13(1), tr. 21–27. [Tải PDF](https://isl.stanford.edu/people/cover/papers/transIT/0021cove.pdf)

Trang PDF 1–2 trình bày quyết định theo mẫu gần nhất. Các kết quả lý thuyết cho phân loại không chứng minh sai số điểm số của NexCV.

<a name="r7"></a>

**[7]** H. Jiang (2019). *Non-Asymptotic Uniform Rates of Consistency for k-NN Regression*. AAAI‑19, tr. 3999–4006. [Tải PDF](https://cdn.aaai.org/ojs/4292/4292-13-7346-1-10-20190706.pdf)

Định nghĩa 2, trang PDF 2 nêu phép lấy trung bình trong một lân cận. NexCV bổ sung trọng số Jaccard và ngưỡng lọc.

<a name="r8"></a>

**[8]** K. Spärck Jones (1972). *A Statistical Interpretation of Term Specificity and Its Application in Retrieval*. Journal of Documentation, 28(1), tr. 11–21. [Tải PDF](https://www.cl.cam.ac.uk/archive/ksj21/ksjdigipapers/jdoc72.pdf)

Bản in lại năm 2004. Phần đầu và thí nghiệm giải thích việc gán trọng số theo tần suất trong tập tài liệu.

<a name="r9"></a>

**[9]** G. Salton, A. Wong và C. S. Yang (1975). *A Vector Space Model for Automatic Indexing*. Communications of the ACM, 18(11), tr. 613–620. [Tải PDF](https://yunus.hacettepe.edu.tr/~tonta/courses/spring2008/bby703/salton-vector-space-model-1975.pdf)

Mục 1 biểu diễn tài liệu bằng vector trọng số và so sánh góc giữa các vector. Bản công bố trước đó của cùng nhóm tác giả có tại [Cornell, báo cáo kỹ thuật TR 74-218, tháng 7/1974 (PDF)](https://ecommons.cornell.edu/server/api/core/bitstreams/27875c09-2f8d-4ba0-8dc8-8d5ec2a0cd1f/content).

<a name="r10"></a>

**[10]** G. Salton và C. Buckley (1988). *Term-Weighting Approaches in Automatic Text Retrieval*. Information Processing & Management, 24(5), tr. 513–523. [Tải PDF](https://www.cs.colostate.edu/~howe/cs640/papers/salton_termWeighting.pdf)

Trang PDF 2 và 4 trình bày cosine và tích TF với IDF. Công thức làm trơn và tỷ lệ phối hợp độ phủ được chọn trong mã NexCV.

<a name="r11"></a>

**[11]** S. E. Robertson, S. Walker, S. Jones, M. M. Hancock-Beaulieu và M. Gatford (1995). *Okapi at TREC-3*. NIST Special Publication 500‑225. [Tải PDF](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/okapi_trec3.pdf)

Trang PDF 3, phương trình (2) trình bày thành phần tần suất và hiệu chỉnh độ dài của BM25. Hàm độ phủ yêu cầu trong dự án là công thức riêng.

<a name="r12"></a>

**[12]** T. Limbong, L. Sitorus, D. Purba và J. Simarmata. *Implementation of Simple Additive Weighting Method in Teachers Teaching Assessment Quality*. UNICEES 2018, kỷ yếu SCITEPRESS 2020, tr. 347–350. [Tải PDF](https://www.scitepress.org/Papers/2018/94921/94921.pdf)

Mục 2.2 và ví dụ ở trang PDF 3 minh họa cộng điểm theo trọng số. Đây là nghiên cứu ứng dụng SAW cho đánh giá giáo viên. Trọng số chấm CV cần được kiểm chứng riêng.
