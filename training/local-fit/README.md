# Bộ phân loại CV–JD cục bộ v3, v4 và v4.1

[Đọc kết quả thực nghiệm](../../evaluation/local-fit/README.md) · [Xem mã suy luận NestJS](../../backend/src/ai-engine/algorithms/local-fit.ts)

Xem [quy trình từ PDF đến kết quả](../../docs/co-che-cham-diem-cv.md) để phân biệt v3 mặc định, [v4 có đối chiếu từng yêu cầu](#v4) và [v4.1 kiểm tra khả năng xử lý JD mới](#v41).

## Chạy ứng dụng

Từ thư mục gốc, chạy `SCORING_VERSION=v3 AI_SIDECAR_ENABLED=false ./start-all.sh` sau khi cài các gói Node.js theo [hướng dẫn](../../README.md). Với v3, máy chạy ứng dụng chỉ cần [các cây quyết định đã học](../../backend/src/ai-engine/algorithms/fit-v3.json), không cần Python, GPU, LLM hay API key.

Để chạy v4, đặt `SCORING_VERSION=v4 AI_SIDECAR_ENABLED=false ./start-all.sh`. Backend đã có [từ vựng, cơ sở SVD, hệ số và ngưỡng v4](../../backend/src/ai-engine/algorithms/fit-v4.json). Dự đoán chạy trong Node.js. Python chỉ phục vụ học lại và phân tích số liệu.

Với v4.1, chạy `SCORING_VERSION=v4.1 AI_SIDECAR_ENABLED=false ./start-all.sh`. Trường `localFit.contextWeight` là tỷ trọng của XGBoost trong ba trọng số phân loại. Giá trị 0 dùng hoàn toàn hồi quy logistic, 1 dùng hoàn toàn XGBoost. Tỷ trọng này chỉ phụ thuộc vào JD và từ vựng đã học.

| Kết quả | Dữ liệu sử dụng | Cách đọc |
| --- | --- | --- |
| `overall`, `grade` | Chỉ CV | Chất lượng CV từ 0 đến 100, hạng A tốt nhất |
| `scoringMetadata.localFit.score` | CV và nội dung tin | Điểm phù hợp từ 0 đến 100. Không phải xác suất được tuyển |
| `scoringMetadata.localFit.label` | Cùng cặp CV–JD | A không phù hợp, B có tiềm năng, C phù hợp |
| `matchedSkills`, `missingSkills` trong `localFit` | Các kỹ năng trong tin mà từ điển nhận diện được | Có hoặc chưa tìm thấy trong văn bản CV. Thiếu bằng chứng trong CV chưa đủ để kết luận ứng viên thiếu kỹ năng |

Một chức danh đơn lẻ không tạo dự đoán phù hợp. Nếu không nhận diện được kỹ năng nào trong JD, trường `skillCoverage` trả về `null`. Các tín hiệu từ vựng vẫn được tính. Khi chấm chung hoặc đổi JD, v3 luôn dùng cùng công thức chất lượng CV. Khuyến nghị phỏng vấn lấy từ nhãn phù hợp, độc lập với hạng chất lượng.

## Chuẩn bị dữ liệu chung và chạy lại v3 bằng CPU

Chạy tại thư mục gốc. Dùng Python 3.11 trên Linux và bộ dữ liệu đã chuẩn bị cho dự án. [Mã chuẩn bị dữ liệu](../cv-feedback-vi/prepare-fit-data.py) cần hai file `train.csv` và `test.csv` của [nguồn CV–JD](https://huggingface.co/datasets/cnamuangtoun/resume-job-description-fit/tree/08978e2) trong `training/cv-feedback-vi/data/cv-jd/`. Nếu đã có `fit.jsonl` đúng phiên bản, bỏ qua bước tạo lại. Không cần tải bất kỳ trọng số mô hình ngôn ngữ nào.

```bash
python3 training/cv-feedback-vi/prepare-fit-data.py
uv venv --python 3.11 training/local-fit/.venv
uv pip install --python training/local-fit/.venv/bin/python -r training/local-fit/requirements.txt
```

Sau khi cài các gói backend và môi trường trên, có thể chạy các bước tính toán ngoại tuyến. **Để kiểm tra bản đã đóng gói**, chạy `training/local-fit/.venv/bin/python training/local-fit/evaluate.py`. Nếu chưa có `selection.json` cục bộ, chương trình kiểm tra mã băm của bộ chấm và lấy cấu hình từ [kết quả đã lưu](../../evaluation/local-fit/results.json). Lệnh này huấn luyện lại ba thuật toán để so sánh, không thay tham số trong backend.

**Để tìm lại cấu hình từ đầu**, chạy ba lệnh sau. Bước xuất ghi lại tham số trong backend. Chạy lại bước build nếu đang dùng backend đã biên dịch.

```bash
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/train.py
"$PY" training/local-fit/export.py
"$PY" training/local-fit/evaluate.py
```

- [train.py](train.py) chọn cấu hình trên 6.294 cặp train, lưu `evaluation/reports/local-fit/selection.json`.
- [export.py](export.py) huấn luyện lại cấu hình đã chọn trên toàn bộ train và xuất các nút, ngưỡng, lá, tần suất từ cùng thông số chuẩn hóa. Mã xuất v3 chỉ hỗ trợ cấu hình thắng là XGBoost. Nếu kết quả chọn thuật toán thay đổi, chương trình dừng trước khi ghi đè.
- [evaluate.py](evaluate.py) chạy lại cả ba thuật toán với cấu hình đã chốt. Chỉ số theo tập được lưu trong `evaluation/reports/local-fit/results.json`. Tệp `predictions.csv` đối chiếu từng cặp bằng số dòng gốc, không chứa văn bản CV hoặc JD.
- [check-engine.ts](check-engine.ts) chạy v2 và v3 qua `AiEngineService`, chặn `fetch`, kiểm tra điểm chất lượng khi thay đổi JD. [evaluate.py](evaluate.py) yêu cầu kết quả phân loại và điểm phù hợp của TypeScript trùng với Python trên từng dòng, kể cả khi bộ lọc đầu vào chặn CV trong ứng dụng.

## Thử kết hợp thuật toán và kiểm tra tin mới

Các lệnh sau độc lập với thao tác xuất bản. Mỗi lệnh đọc cấu hình đã chốt trong [evaluation/local-fit](../../evaluation/local-fit/) và ghi báo cáo khác tên vào `evaluation/reports/local-fit/`. Chạy lần lượt từ gốc sau khi chuẩn bị môi trường và `fit.jsonl` như trên.

```bash
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/ensemble.py
"$PY" training/local-fit/latent_fit.py
"$PY" training/local-fit/unseen_jobs.py
"$PY" training/local-fit/ablation.py
```

| Lệnh | Phép thử | Báo cáo |
| --- | --- | --- |
| [ensemble.py](ensemble.py) | Bỏ phiếu mềm đều và có trọng số, stacking, lấy mẫu lại theo CV | `ensemble.json` |
| [latent_fit.py](latent_fit.py) | Logistic Regression với tích ngoài của hai vector sau TruncatedSVD | `latent-fit.json` |
| [unseen_jobs.py](unseen_jobs.py) | Chia nhóm theo mã băm JD, giữ nguyên các CV validation, so sánh khi đã gặp và chưa gặp JD | `unseen-jobs.json` |
| [ablation.py](ablation.py) | Bỏ từng nhóm đặc trưng của Logistic Regression, kiểm tra cả hai cách chia | `ablation.json` |

Các chương trình này chỉ chạy thí nghiệm trên CPU. Chúng không xuất mô hình vào backend và không thay đổi phản hồi của API. Mục [nghiên cứu và số liệu](../../docs/co-che-cham-diem-cv.md#thu-nghiem) giải thích cách tính và các giới hạn.

## Cách học từ dữ liệu của v3

[dataset.py](dataset.py) kiểm tra SHA-256 của file gốc. Chỉ những dòng `split=train` tham gia chọn cấu hình. Kiểm tra chéo phân tầng theo nhóm chia 521 CV thành 5 phần với seed 42. Mỗi lần dùng bốn phần để học, phần còn lại để dự đoán. Tất cả các tin ghép với cùng một CV nằm chung một phần. Từ vựng, tần suất từ, độ dài trung bình, các cột nổi bật và thông số chuẩn hóa được tính lại từ phần học của từng lượt.

### Ba tín hiệu đối sánh

[Bộ trích xuất dùng chung](../../backend/src/ai-engine/algorithms/local-fit-features.ts) xử lý văn bản tiếng Anh và tiếng Việt, chuẩn hóa bí danh kỹ năng và tính trực tiếp trên toàn bộ JD. Dữ liệu không cần cột thẻ kỹ năng riêng.

1. **TF-IDF** dùng trọng số $(1+\ln tf)\,(1+\ln((1+N)/(1+df)))$ cho từ xuất hiện trong tài liệu và lấy cosine giữa hai vector. Mỗi CV và JD phân biệt được đếm một lần trong $N$. Từ vựng học được chỉ chứa các từ có trong JD và xuất hiện ở ít nhất ba tài liệu của phần học. Từ ngoài từ vựng vẫn tham gia tính độ tương đồng với $df=1$.
2. **BM25** dùng JD làm truy vấn và CV làm tài liệu. Với $k_1=1{,}5$, $b=0{,}75$, đặt $q_t=tf_{JD}(t)\ln((N+1)/(df_t+0{,}5))$. Điểm chuẩn hóa bằng tổng $q_t\,tf_{CV}(t)/(tf_{CV}(t)+k_1(1-b+bL/\bar L))$ chia tổng $q_t$. $L$ là độ dài CV sau tách từ và $\bar L$ là trung bình trên các CV của phần học. Mẫu số loại bỏ hệ số chung $k_1+1$ của BM25, đưa điểm về thang 0–1.
3. **Khớp kỹ năng** dùng tỷ lệ kỹ năng của JD tìm thấy trong CV, sau khi chuẩn hóa và loại trùng. Nếu JD không có kỹ năng được nhận diện, đặc trưng số được mã hóa bằng 0 cùng số kỹ năng JD bằng 0 để phân biệt với trường hợp không khớp.

### Chọn trọng số và ngưỡng

Phép đối chứng tuyến tính thử 231 bộ trọng số không âm có tổng bằng 1, bước 0,05. Với mỗi bộ, chương trình làm tròn điểm về thang 100, kiểm tra mọi cặp ngưỡng nguyên $1\le l<h\le100$. Điểm dưới $l$ là A, từ $l$ đến dưới $h$ là B và phần còn lại là C.

[Ba thuật toán](train.py) đều dùng độ tương đồng, độ phủ từ, các đại lượng thành phần của BM25, các chỉ số khớp kỹ năng và vector TF-IDF của CV, JD, phần giao. Logistic Regression thử bảy cách phân bổ trọng số cho các nhóm đặc trưng, gồm tích các tọa độ TF-IDF nổi bật. Random Forest thử ba cấu hình với 200 cây trên các tọa độ nổi bật. XGBoost thử độ sâu 4, 5, 6 và 100, 175, 250, 350 vòng trên toàn bộ tọa độ thưa. Mỗi vòng XGBoost có ba cây tương ứng ba lớp.

Từ các dự đoán ngoài phần học, thử ngưỡng tương đối $t_A=1$, $t_B,t_C$ từ 0,60 đến 1,50 với bước 0,05. Chọn theo accuracy, ưu tiên macro-F1 nếu các cấu hình bằng accuracy. Với cấu hình tốt nhất mỗi thuật toán, thử thêm các trọng số từ tập $\{0, 0{,}025, 0{,}05, 0{,}10, 0{,}20, 0{,}30\}$ cho ba tín hiệu đã chuẩn hóa. Gọi tổng có trọng số là $s$. Khi bằng số câu đúng, ưu tiên tổng trọng số nhỏ hơn. Trường hợp cả ba bằng 0 giữ nguyên kết quả phân loại đã điều chỉnh ngưỡng.

Với đầu ra ba lớp $p$, tính $u=(p_A e^{-s},p_B/t_B,p_C e^s/t_C)$. Nhãn là lớp có $u$ lớn nhất. Điểm phù hợp là $\operatorname{round}((50u_B+100u_C)/(u_A+u_B+u_C))$. Điểm tóm tắt cả ba lớp nên không thể suy lại nhãn bằng các mốc 50 và 72 của v2. Tập validation chỉ dùng sau khi chốt cấu hình.

<a id="v4"></a>

## Học lại và kiểm tra v4

Dùng cùng `fit.jsonl`, phiên bản Python và gói phụ thuộc như v3. Để kiểm tra một PDF có sẵn, chỉ cần các gói backend và lệnh sau từ thư mục gốc.

```bash
backend/node_modules/.bin/ts-node -P backend/tsconfig.json evaluation/scripts/verify-local-v4.ts
```

### Kiểm tra trọng số đã đóng gói

Trên bản dự án mới tải về, sau khi chuẩn bị dữ liệu và Python, chạy các lệnh sau. Hai chương trình học lại để đối chiếu, không ghi lên tệp trọng số trong backend.

```bash
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/evaluate_v4.py
"$PY" training/local-fit/transfer_v4.py
```

- [evaluate_v4.py](evaluate_v4.py) kiểm tra SHA-256, lấy cấu hình từ [kết quả đã lưu](../../evaluation/local-fit/v4-results.json) nếu chưa có lựa chọn cục bộ. Khi có `evaluation/reports/local-fit/v4/selection.json`, chương trình yêu cầu bản xuất bên cạnh nó trùng khớp tệp trong backend. Đầu ra là `evaluation/reports/local-fit/v4/v4-results.json`.
- [check-v4.ts](check-v4.ts) chạy bộ phân loại NestJS ở tháng tham chiếu của mô hình. Python kiểm tra từng nhãn và điểm nguyên của 7.987 cặp, cùng trạng thái hợp lệ và chất lượng của 1.693 cặp validation. Bộ chấm trong ứng dụng dùng tháng hiện tại cho việc làm đang tiếp diễn.
- [transfer_v4.py](transfer_v4.py) chạy thí nghiệm riêng cho tin mới, gồm các lần tách đồng thời theo CV và JD. Mỗi nhóm JD ngoài được loại trước cả bước chọn siêu tham số. Kết quả ở `evaluation/reports/local-fit/v4/transfer-v4.json`. Chương trình dùng [cấu hình v4 đã công bố](../../evaluation/local-fit/v4-results.json) làm đối chứng.
- Các tệp lưu trong `evaluation/reports/` chỉ dùng cục bộ. Báo cáo đã chốt trong `evaluation/local-fit/` chỉ chứa thống kê, cấu hình và ví dụ mô phỏng.

### Tìm lại cấu hình trên 6.294 cặp train

```bash
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/v4.py
cmp evaluation/reports/local-fit/v4/fit-v4.json backend/src/ai-engine/algorithms/fit-v4.json
```

[v4.py](v4.py) ghi `selection.json` và `fit-v4.json` vào `evaluation/reports/local-fit/v4/`. Dùng `--export-only` để học lại từ lần chọn đã lưu. `cmp` không in gì nếu hai tệp giống hệt. Nếu huấn luyện một phiên bản mới, xem cấu hình và khác biệt trước khi thay bản v4 đang dùng. Các lệnh sau dành cho trường hợp muốn thử bản xuất mới trong backend.

```bash
cp evaluation/reports/local-fit/v4/fit-v4.json backend/src/ai-engine/algorithms/fit-v4.json
"$PY" training/local-fit/evaluate_v4.py
(cd backend && npm run build && npm run test:scoring)
```

### Quy trình chọn tham số

1. [v4-features.ts](v4-features.ts) nhận văn bản và cặp chỉ số, không nhận nhãn. Dùng cùng bộ luật [tách yêu cầu](../../backend/src/ai-engine/algorithms/fit-v4/requirements.ts), [suy luận bằng chứng](../../backend/src/ai-engine/algorithms/fit-v4/evidence.ts) và [biểu diễn nghề](../../backend/src/ai-engine/algorithms/fit-v4/features.ts) với ứng dụng.
2. Chia 5 phần theo CV. Chỉ dùng phần học để xác định từ vựng, tần suất, chuẩn hóa và cơ sở TruncatedSVD. Vòng chọn thử 18 cấu hình Logistic Regression và 2 cấu hình XGBoost. Với từng cấu hình, ngưỡng A bằng 1, ngưỡng B và C chạy từ 0,60 đến 1,50 bước 0,05. Chọn accuracy ngoài phần học cao nhất, dùng macro-F1 nếu hòa.
3. Học lại cấu hình đã chọn trên toàn bộ train. [Bản v4 phát hành thử](../../backend/src/ai-engine/algorithms/fit-v4.json) dùng Logistic Regression. Tệp gồm ba vector hệ số, ba hệ số chặn, cơ sở chiếu 16 chiều, thống kê và ngưỡng. Các hệ số nhân từng nhóm đặc trưng đã được gộp vào vector hệ số.
4. Sau khi cố định mô hình, kiểm tra validation, thử bỏ nhóm đặc trưng, đo lại khi giữ riêng JD và so sánh với kết quả v3. [Báo cáo](../../docs/co-che-cham-diem-cv.md#ket-qua-v4) phân biệt số liệu theo quy ước cũ, số liệu trên các cặp qua bộ lọc và kết quả trực tiếp của bộ phân loại.

<a id="v41"></a>

## Giai đoạn 2 · Kiểm tra và học lại v4.1 trên CPU

[Tham số v4.1](../../backend/src/ai-engine/algorithms/fit-v4.1.json) gồm hai hồi quy logistic, 1.050 cây XGBoost, cơ sở SVD, từ vựng và 349 vector JD theo từ vựng dùng chung. Tệp không chứa văn bản CV, vector riêng của từng CV hoặc nhãn của từng cặp. Tệp có thông tin thống kê về từ ngữ của các JD đã học. [Báo cáo](../../docs/co-che-cham-diem-cv.md#giai-doan-2-v41) giải thích cách phối hợp và giới hạn độ chính xác.

### Kiểm thử bản đã đóng gói

Chạy từ thư mục gốc. Lệnh đầu chỉ cần các gói backend. Hai lệnh Python dùng môi trường đã chuẩn bị ở trên. Lệnh cuối cần `fit.jsonl` và chạy lâu hơn vì học lại theo từng nhóm JD để kiểm chứng. Không khởi động dịch vụ mô hình hay cần tài khoản bên ngoài.

```bash
backend/node_modules/.bin/ts-node -P backend/tsconfig.json evaluation/scripts/verify-local-v4.ts v4.1
PY=training/local-fit/.venv/bin/python
"$PY" training/local-fit/test_v41.py
"$PY" training/local-fit/evaluate_v41.py
```

[evaluate_v41.py](evaluate_v41.py) đọc cấu hình cục bộ trong `evaluation/reports/local-fit/v4.1/hybrid/` nếu có. Khi chưa có, chương trình lấy các lựa chọn từ [kết quả đóng gói](../../evaluation/local-fit/v4.1-results.json). Chương trình kiểm tra mã băm, kiểm chứng lại v3 và v4, đối chiếu nhãn, điểm, trọng số và tỷ lệ phối hợp với TypeScript. Báo cáo mới nằm ở `evaluation/reports/local-fit/v4.1/hybrid/v4.1-results.json`. Các lệnh không thay tham số trong backend.

### Tái lập từ 6.294 cặp train

Muốn chỉ học lại bản đã chọn, chạy `"$PY" training/local-fit/v41.py --export-only evaluation/local-fit/v4.1-results.json`. Muốn tìm lại cả ngưỡng trên từng phần học, chạy lần lượt các lệnh sau. Có thể chạy lại riêng từng nhóm bằng số tương ứng.

```bash
set -e
PY=training/local-fit/.venv/bin/python
OUT=evaluation/reports/local-fit/v4.1/hybrid
"$PY" training/local-fit/v41.py
for group in 0 1 2 3 4; do
  "$PY" training/local-fit/v41.py --exclude-job-group "$group"
done
cmp "$OUT/fit-v4.1.json" backend/src/ai-engine/algorithms/fit-v4.1.json
"$PY" training/local-fit/evaluate_v41.py
```

- [v41.py](v41.py) chỉ đọc train khi chọn tham số. Vòng chọn cho hồi quy logistic giữ riêng cả CV và JD, chia mỗi phía thành 5 nhóm, chạy 25 tổ hợp cho mỗi seed 42, 31, 73. Từ vựng, IDF, chuẩn hóa, SVD và trọng số theo CV đều lấy từ phần học của từng lượt. [occupations.ts](occupations.ts) chỉ nhận văn bản và chỉ số tài liệu.
- Với 825 cặp số hiệu chỉnh, ưu tiên recall B và C cùng đạt 30% trở lên và tỷ lệ A thành C tối đa 13% trên các dự đoán ngoài phần học. Nếu không đạt, chọn tổng mức vi phạm thấp nhất. Sau đó tối đa hóa `accuracy + 0,1 × macro-F1`, ưu tiên tổng độ lớn hiệu chỉnh nhỏ hơn nếu bằng điểm. Các giới hạn trên train không bảo đảm mức tương tự trên validation.
- XGBoost dùng cấu hình đối chứng v4, chia 5 phần theo CV để chọn ngưỡng. Chương trình ghi `selection.json` và bản xuất. Mỗi lượt `--exclude-job-group` bỏ hẳn nhóm tương ứng trước khi chọn lại cả hai bộ tham số và ghi `nested-0.json` đến `nested-4.json`. `cmp` kiểm tra tệp trọng số có giống hệt bản đã đóng gói hay không.
