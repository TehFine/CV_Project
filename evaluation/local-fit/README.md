# Đánh giá độ phù hợp CV–JD bằng thuật toán cục bộ

**Bộ chấm v3 mặc định dùng XGBoost dự đoán đúng 1.062/1.693 cặp validation (62,73%).** Bản v2 đúng 713 cặp (42,11%). Cùng một cách tính, v3 đúng thêm 349 cặp, tăng 20,61 điểm phần trăm. Logistic Regression gốc đúng 1.074 cặp (63,44%), hơn XGBoost v3 12 cặp.

**[V4.1 ở giai đoạn 2](#ket-qua-v41)** đạt 63,73% trên validation, 51,92% khi giữ riêng JD với ngưỡng cố định và 51,45% khi chọn lại ngưỡng trong từng lượt giữ riêng. Chưa đạt mục tiêu 70–75%.

**[V4 thử nghiệm](#ket-qua-v4)** đúng 1.067/1.693 cặp (63,02%), macro-F1 0,6121. Xem [báo cáo triển khai](../../docs/co-che-cham-diem-cv.md#ket-qua-v4) và [định dạng bộ kiểm thử độc lập](#du-lieu-doc-lap).

[Chạy lại thí nghiệm](../../training/local-fit/README.md) · [Bảng số liệu và ma trận nhầm lẫn dạng JSON](results.json) · [Mã chấm trên NestJS](../../backend/src/ai-engine/algorithms/local-fit.ts)

> Trong 1.693 cặp validation ban đầu, chỉ ba cặp chứa tin chưa xuất hiện trên train. [Báo cáo quy trình và thí nghiệm bổ sung](../../docs/co-che-cham-diem-cv.md#thu-nghiem) đo cả [phối hợp ba bộ phân loại](ensemble.json), [LSA](latent-fit.json), [học lại khi giữ riêng JD](unseen-jobs.json) và [ảnh hưởng của từng nhóm đặc trưng](ablation.json). XGBoost đạt 50,74% khi cả CV và JD của cặp đang xét đều vắng mặt ở lượt học tương ứng.

## 1. Đo điều gì?

Dữ liệu gồm 7.987 cặp lấy từ 643 CV và 351 JD phân biệt. Mỗi cặp mang một trong ba nhãn A (Không phù hợp), B (Có tiềm năng phù hợp), C (Phù hợp). Bộ dữ liệu không có điểm chuẩn về hình thức hoặc chất lượng CV. **Accuracy ở đây đo khả năng phân loại CV theo yêu cầu của một tin tuyển dụng.**

- V2 dùng khuyến nghị của hệ chuyên gia để đối chiếu. Dưới 50 điểm là A, 50–71 là B, từ 72 là C.
- V3 giữ điểm chất lượng CV và hạng A–D riêng. Chỉ bộ phân loại phù hợp quyết định nhãn A/B/C khi có JD.
- Cả hai chạy trên CPU, tắt dịch vụ mô hình và chặn `fetch`. Kết quả v2 khớp lần đo trước ở cả 7.987 dòng. Điểm phù hợp và nhãn của XGBoost trong TypeScript khớp với Python trên **7.987/7.987** dòng khi kiểm tra trực tiếp bộ phân loại.

## 2. Chọn cấu hình trên train

Có 6.294 cặp train từ 521 CV và 349 tin. Kiểm tra chéo 5 phần theo CV, seed 42. Mỗi cặp nhận dự đoán từ thuật toán chưa dùng CV của cặp đó để học. Trọng số, ngưỡng và cấu hình được chọn bằng các dự đoán này. Các điểm trong bảng này dùng để chọn phiên bản và có thể lạc quan.

| Phương pháp | Đúng / 6.294 | Accuracy | Macro-F1 |
| --- | ---: | ---: | ---: |
| Tổng có trọng số của 3 tín hiệu | 3.194 | 50,75% | 0,3467 |
| Logistic Regression | 4.377 | 69,54% | 0,6808 |
| Random Forest | 4.363 | 69,32% | 0,6711 |
| **XGBoost** | **4.397** | **69,86%** | **0,6822** |

Thử 231 cách cộng TF-IDF, BM25 và khớp kỹ năng với 4.950 cặp ngưỡng. Cách cộng tốt nhất trên train cho trọng số lần lượt là 100%, 0%, 0% và ngưỡng 9, 10 trên thang 100. Trên validation, quy tắc này nhận ra rất ít mẫu B và C.

Trong 22 cấu hình học máy, **XGBoost với 350 vòng, độ sâu tối đa 5** đạt accuracy kiểm tra chéo cao nhất. Bản v3 dùng cấu hình này trước khi đo validation. Không đổi sang Logistic Regression sau khi xem điểm. Ngưỡng tương đối A/B/C lần lượt là 1, 1,05 và 0,70. Thử cộng thêm ba tín hiệu sau các cây không làm tăng số cặp đúng nên cả ba hệ số cộng thêm là 0.

XGBoost đã sử dụng cả ba tín hiệu ngay trong các cây. Tỷ trọng giảm hàm mất mát trên train (total gain) theo nhóm gồm TF-IDF và độ phủ từ 97,12%, BM25 1,22%, khớp kỹ năng 0,54% và độ dài văn bản cùng số từ phân biệt 1,11%. Các tỷ lệ này mô tả những lần chia nhánh trong toàn bộ tập cây. Không dùng chúng làm trọng số cộng điểm cho một CV.

## 3. Đánh giá trên toàn bộ validation

Tập validation có 122 CV, 312 JD và 1.693 cặp, gồm 896 A, 376 B, 421 C. Không có CV nào trùng train sau chuẩn hóa. Chỉ **3/1.693 cặp** chứa JD chưa xuất hiện trong train. Phép đo chủ yếu phản ánh khả năng xử lý CV mới trên các tin đã gặp.

Bộ lọc đầu vào từ chối 32 cặp (9 A, 16 B, 7 C). Để so sánh trực tiếp với lần đo v2, bảng dưới quy ước các cặp này là A như kết quả nội bộ của v2. Khi dùng ứng dụng thực, API báo tài liệu không hợp lệ và không lưu nhãn tuyển dụng cho chúng.

| Phương pháp | Đúng | Accuracy | Macro-F1 | Recall A | Recall B | Recall C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Luôn chọn A | 896 | 52,92% | 0,2307 | 100% | 0% | 0% |
| V2 cũ | 713 | 42,11% | 0,3042 | 64,96% | 29,52% | 4,75% |
| Tổng có trọng số | 853 | 50,38% | 0,3046 | 87,95% | 5,05% | 10,93% |
| **Logistic Regression** | **1.074** | **63,44%** | **0,6068** | 68,86% | 45,48% | 67,93% |
| Random Forest | 1.019 | 60,19% | 0,5547 | 68,97% | 30,32% | 68,17% |
| **XGBoost tích hợp v3** | **1.062** | **62,73%** | **0,5976** | 68,53% | 43,88% | 67,22% |

Khi bỏ qua bộ lọc và đưa trực tiếp cả 1.693 cặp vào từng bộ phân loại, Logistic Regression đạt 64,32%, Random Forest 61,08% và XGBoost 63,02%. Nếu chỉ tính **1.661 cặp qua bộ lọc**, v3 đạt 1.053/1.661 (63,40%).

### Ma trận nhầm lẫn v3

| Nhãn gốc | Dự đoán A | Dự đoán B | Dự đoán C |
| --- | ---: | ---: | ---: |
| A | 614 | 129 | 153 |
| B | 170 | 165 | 41 |
| C | 122 | 16 | 283 |

V3 nhận đúng 283/421 cặp C, tăng từ 20/421. Nhóm B còn khó nhất. Có 170/376 cặp B bị xếp vào A. V3 cũng gán nhầm 153 cặp A thành C, tăng từ 34 cặp ở v2. Cần người đọc đối chiếu các kỹ năng và yêu cầu thực tế khi xem kết quả.

Accuracy khi chấm lại chính train đạt 98,67% với XGBoost, 99,97% với Random Forest và 91,58% với Logistic Regression theo quy ước trên. Chênh lệch lớn với validation cho thấy dấu hiệu học quá khớp. Không dùng accuracy gộp 7.987 cặp để mô tả hiệu quả trên CV mới.

## 4. So với checkpoint 1.850 trên cùng 128 cặp

Dùng đúng [nhóm so sánh checkpoint](../fit/README.md) gồm 51 A, 35 B, 42 C. Đã kiểm tra SHA-256 của dữ liệu, thứ tự nhãn gốc, cách chọn mẫu và sự trùng khớp mã băm đầu vào của hai lần đo Qwen. Chỉ tính lại chỉ số từ dự đoán [CPU](../fit/cpu-reference-1850.json) và [T4](../fit/comparison-t4-1850-2200.json) đã lưu. Không tải hay chạy LLM.

| Phương pháp | Đúng / 128 | Accuracy | Macro-F1 |
| --- | ---: | ---: | ---: |
| V2 | 45 | 35,16% | 0,2485 |
| Logistic Regression | 75 | 58,59% | 0,5554 |
| Random Forest | 85 | 66,41% | 0,6382 |
| XGBoost v3 | 81 | 63,28% | 0,6055 |
| Checkpoint 1.850 CPU | 91 | 71,09% | 0,6954 |
| Checkpoint 1.850 T4 | 92 | 71,88% | 0,7024 |

Hai cặp bị bộ lọc cục bộ từ chối. Nếu so riêng các bộ phân loại trên cả 128 cặp như Qwen, Logistic Regression đúng 75, Random Forest đúng 86 và XGBoost đúng 82. Nhóm này từng được dùng chọn checkpoint và nằm trong validation. Không có kết quả Qwen trên toàn bộ 1.693 cặp để so sánh.

## 5. Thử trên ứng dụng

Khi chạy [CV mẫu PDF](../../backend/test/fixtures/resume.pdf) trong trình duyệt, điểm chất lượng là 70/100 ở cả hai lần chấm chung và chấm theo tin Node.js Backend Developer. Tin này có điểm phù hợp 36/100, nhãn A. Hệ thống tìm thấy 2/4 kỹ năng nhận diện trong tin. Kết quả trình bày được cả trên màn hình 390 px và 1.280 px.

![Hai điểm độc lập trên ứng dụng](demo.png)

Kiểm tra thêm [40 CV giả lập](../fixtures/cvs.ts) cho thấy giới hạn với mô tả ngắn. Điểm phù hợp xếp CV đúng nghề cao hơn CV trái nghề ở 8/8 cặp, nhưng chỉ cao hơn CV bị lược kỹ năng ở 4/8 cặp. Đây là kiểm tra thứ tự, không có nhãn A/B/C chuẩn. Chưa thể suy ra độ chính xác cho các tin tiếng Việt ngắn từ kết quả validation trên bộ dữ liệu này.

<a id="ket-qua-v4"></a>

## 6. Thử nghiệm v4 và các đối chứng

| Phiên bản trên validation | Đúng / 1.693 | Accuracy | Macro-F1 | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V3 đang mặc định | 1.062 | 62,73% | 0,5976 | 43,88% | 67,22% | 153 |
| V4 đã đóng gói | 1.067 | 63,02% | 0,6121 | 51,06% | 72,45% | 169 |
| XGBoost với đặc trưng v4 | 1.079 | 63,73% | 0,6082 | 43,88% | 71,02% | 163 |
| Logistic Regression chọn bằng cách giữ riêng CV và JD trên train | 1.057 | 62,43% | 0,5863 | 40,96% | 60,57% | 132 |

Bảng dùng cùng quy ước 32 cặp bị từ chối tính A như mục 3. Trên 1.661 cặp thực sự qua bộ lọc, v4 đúng 1.058 cặp (63,70%). V4 đã chọn Logistic Regression bằng kiểm tra chéo trên train trước khi đo validation. Khoảng phân vị 95% theo CV của thay đổi accuracy giữa v4 và v3 từ −2,18 đến +2,79 điểm phần trăm. Khi giữ riêng JD, v4 đạt 48,38%, XGBoost với đặc trưng v4 đạt 49,79% và v3 đạt 50,74%. Chưa đủ cơ sở thay v3 làm mặc định.

| Tệp kết quả | Nội dung kiểm tra |
| --- | --- |
| [v4-results.json](v4-results.json) | Chọn cấu hình, độ phủ bằng chứng, ma trận nhầm lẫn, ba cách tính theo bộ lọc, 128 cặp lịch sử, xếp hạng trong từng JD, ảnh hưởng khi bỏ đặc trưng và giữ riêng JD |
| [transfer-v4.json](transfer-v4.json) | Kiểm tra chéo lồng nhau, chọn lại mức điều chuẩn mà không dùng nhãn của nhóm JD ngoài |
| [v4-examples.json](v4-examples.json) | PDF mẫu, 12 ca kiểm tra luật song ngữ và 40 hồ sơ mô phỏng |
| [Ảnh kết quả v4](demo-v4.png) | Màn hình ứng viên sau khi tải PDF qua ứng dụng với dữ liệu demo |

Đọc [báo cáo triển khai](../../docs/co-che-cham-diem-cv.md#ket-qua-v4) hoặc [chạy lại trên CPU](../../training/local-fit/README.md#v4).

<a id="ket-qua-v41"></a>

### 6.1. V4.1 · Báo cáo tiến độ giai đoạn 2

[Báo cáo phương pháp](../../docs/co-che-cham-diem-cv.md#giai-doan-2-v41) · [Kết quả và cấu hình](v4.1-results.json) · [Chạy lại](../../training/local-fit/README.md#v41) · [Ảnh chụp trên web cục bộ](demo-v4.1.png)

| Cùng 1.693 cặp validation | V3 | V4 | V4.1 |
| --- | ---: | ---: | ---: |
| Theo quy ước tính 32 cặp bị chặn là A | 1.062 · 62,73% | 1.067 · 63,02% | 1.079 · 63,73% |
| Chỉ xét 1.661 cặp qua bộ lọc | 1.053 · 63,40% | 1.058 · 63,70% | 1.070 · 64,42% |
| Bộ phân loại trước bộ lọc | 1.067 · 63,02% | 1.082 · 63,91% | 1.097 · 64,80% |
| Loại nhóm JD khỏi phần học, giữ ngưỡng ban đầu | 859 · 50,74% | 819 · 48,38% | 879 · 51,92% |

**Cách đọc.** Nhãn thực tế theo hàng A, B, C. Cột là dự đoán của v4.1 trên validation gốc theo quy ước đầu tiên.

| Nhãn | Dự đoán A | Dự đoán B | Dự đoán C |
| --- | ---: | ---: | ---: |
| A | 615 | 118 | 163 |
| B | 171 | 165 | 40 |
| C | 106 | 16 | 299 |

Số đúng tăng ròng 12 cặp so với v4, macro-F1 giảm từ 0,6121 xuống 0,6082. Trong cùng một tin, v4.1 xếp C cao hơn A ở 1.067/1.615 phép so sánh và cao hơn B ở 217/336 phép so sánh. Chỉ tính các CV qua bộ lọc và giữ các lần hòa trong mẫu số.

**Hiệu chỉnh lồng nhau theo từng nhóm JD.** Trong mỗi lượt, nhóm JD kiểm tra được loại khỏi phần học và phần chọn ngưỡng. Ngưỡng được chọn lại bằng dữ liệu train còn lại.

| Phiên bản | Đúng / 1.693 | Accuracy | Macro-F1 | Recall B | Recall C | A thành C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V4, hiệu chỉnh lồng nhau | 847 | 50,03% | 0,3830 | 15,16% | 25,65% | 142 |
| **V4.1, hiệu chỉnh lồng nhau** | **871** | **51,45%** | **0,4213** | **23,94%** | **28,50%** | **124** |

V4.1 lồng nhau đúng thêm 24 cặp so với kết quả v4 lồng nhau đã công bố. Một lượt chọn ngưỡng trong năm lượt chưa đạt đủ các giới hạn recall B, recall C và A thành C ở train. Trên 1.693 cặp giữ riêng JD, quy tắc luôn dự đoán A đạt 52,92%, còn v4.1 lồng nhau đạt 51,45%. Mục tiêu giai đoạn 2 chưa đạt. Giai đoạn 3 chưa bắt đầu.

**Kiểm thử lần cuối.** Không cộng số lượng của các bộ kiểm thử vì có ca trùng nhau.

| Nội dung | Kết quả |
| --- | --- |
| Backend, chấm điểm và API | 117/117, 132/132 và 17/17. Bản build NestJS có đủ ba tệp tham số và trùng khớp mã nguồn. |
| Frontend | 4/4, kiểm tra mã và build thành công. Đã tải PDF thật trên ứng dụng cục bộ và lấy lại kết quả lưu trong MongoDB tạm. |
| Python | 8/8 kiểm thử nhỏ về chia nhóm, ẩn nhãn, hiệu chỉnh, trọng số và phối hợp. |
| Python so với TypeScript | 7.987/7.987 cặp khớp nhãn và điểm. 64 JD rút ngắn khớp thêm 30 trường hợp dùng hồi quy và 34 trường hợp phối hợp. Không tính chúng vào accuracy. Sai số tuyệt đối lớn nhất của trọng số lớp dưới 0,000001. |
| Cổng kiểm tra CV và chất lượng | Giữ nguyên trên 1.693/1.693 cặp. Không gọi `fetch` trong phép đo cục bộ. |
| [Ví dụ có kiểm soát](v4.1-examples.json) | 12/12 ca quy tắc tiếng Việt và tiếng Anh đạt. Cả 40 tình huống giữ nguyên chất lượng CV. CV đủ kỹ năng được chấm cao hơn CV thiếu kỹ năng ở 7/8 nghề, cao hơn CV trái nghề ở 7/8 nghề. |

**Hai giới hạn trong ví dụ mô phỏng.** Ở nhóm fullstack, CV đủ kỹ năng nhận 66 điểm, CV bớt kỹ năng nhận 68 điểm. Ở nhóm backend, CV đúng nghề và trái nghề cùng nhận 49 điểm. Đây là kiểm thử hành vi, chưa có nhãn độc lập từ chuyên gia. Giữ v3 làm mặc định và chưa chuyển sang giai đoạn 3.

<a id="du-lieu-doc-lap"></a>

## 7. Chuẩn bị bộ kiểm thử độc lập

Giai đoạn này cần CV và JD chưa sử dụng trong dự án cùng nhãn do con người xác lập trước khi xem đầu ra của hệ thống. Dùng thư mục riêng ngoài Git hoặc `evaluation/reports/independent/` đã được loại khỏi Git. Mỗi người tham gia chỉ nên cung cấp dữ liệu được phép sử dụng cho đánh giá. Giữ các tệp văn bản ở UTF-8.

Ví dụ sau minh họa cấu trúc `pairs.json` bằng tên tệp và nhãn giả. Khi dùng nhãn thật, đặt `annotation` thành `human` và cung cấp nhãn đã được người đánh giá xác nhận. Trường này do người tạo khai báo. Chương trình không thể xác minh ai gán nhãn.

```json
{
  "annotation": "fixture",
  "pairs": [
    {
      "pdf": "cv-01.pdf",
      "transcript": "cv-01.txt",
      "jd": "job-01.txt",
      "cvLanguage": "en",
      "jdLanguage": "vi",
      "label": "B"
    }
  ]
}
```

- `pdf` và `jd` trỏ đến tệp trong cùng thư mục dữ liệu. `jd` chứa nội dung tin bằng tiếng Việt. `cvLanguage` nhận `vi` hoặc `en`. `label` nhận `A`, `B` hoặc `C`.
- `transcript` trỏ đến bản chép tay để kiểm tra riêng lỗi đọc PDF. Cần trường này nếu PDF không đọc được hoặc vượt giới hạn 10 MB của phép thử. Khi thiếu bản chép tay của một PDF đọc được, kết quả chấm văn bản chuẩn chỉ tính trên các hồ sơ có bản chép tay.
- Chuẩn bị `training/cv-feedback-vi/data/cv-jd/fit.jsonl` đúng SHA-256 để loại trùng và cài các gói backend. Chạy từ thư mục gốc. Lệnh đầu kiểm tra dữ liệu rồi tạo mới `locked.sha256`. Lệnh thứ hai kiểm tra mã băm trước khi chấm bằng v3 và v4.

```bash
DIR=evaluation/reports/independent
TS=backend/node_modules/.bin/ts-node
"$TS" -P backend/tsconfig.json evaluation/scripts/independent-v4.ts freeze "$DIR"
"$TS" -P backend/tsconfig.json evaluation/scripts/independent-v4.ts evaluate "$DIR" > "$DIR/results.json"
```

[Công cụ](../scripts/independent-v4.ts) từ chối ghi đè mã băm, từ chối cặp lặp và kiểm tra trùng văn bản sau chuẩn hóa Unicode, chữ hoa thường và khoảng trắng. Cần kiểm tra thủ công các JD diễn đạt lại và các bản CV sửa đổi của cùng người. Một lần đánh giá mới nên dùng thư mục mới và lưu lại mã băm ban đầu để đối chiếu.

Kết quả gồm hai phiên bản, mỗi phiên bản chia theo nguồn PDF hoặc bản chép tay và theo ngôn ngữ CV. `accuracy_accepted` là số đúng chia số có nhãn dự đoán. `correct_over_all` chia số đúng cho toàn bộ mẫu đầu vào, kể cả lượt bị từ chối. `rejected_ABC` đếm lượt không có kết quả theo nhãn gốc. `macro_f1_accepted` là `null` khi không đủ cả ba lớp trong phần được chấm. Không dùng số liệu mô phỏng để kết luận đạt mục tiêu kiểm chứng độc lập.
