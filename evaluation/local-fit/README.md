# Đánh giá độ phù hợp CV–JD bằng thuật toán cục bộ

**Bộ chấm v3 dùng XGBoost dự đoán đúng 1.062/1.693 cặp validation (62,73%).** Bản v2 đúng 713 cặp (42,11%). Cùng một cách tính, v3 đúng thêm 349 cặp, tăng 20,61 điểm phần trăm. **Logistic Regression đạt cao nhất trên validation** với 1.074 cặp đúng (63,44%), hơn XGBoost 12 cặp.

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
