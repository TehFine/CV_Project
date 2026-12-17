# Kết quả phân loại mức độ phù hợp CV–JD

NexCV chọn **checkpoint 1.850** theo accuracy trên 128 cặp dùng để so sánh sáu checkpoint. Bản này dự đoán đúng **92/128 cặp (71,88%) trên T4** và **91/128 cặp (71,09%) trên CPU Colab**. Khi mô tả phiên bản chạy trên CPU, nên ghi rõ kết quả CPU và môi trường đo.

## Tác vụ và dữ liệu

[Notebook](../../training/cv-feedback-vi/train.ipynb) fine-tune Qwen2.5-1.5B-Instruct bằng QLoRA. [Adapter](../../ai-sidecar/checkpoints/fit-1850/adapter-step-1850.zip) dùng LoRA hạng 8, alpha 16, với 2.179.072 tham số ở các phép chiếu truy vấn, khóa, giá trị và đầu ra của cơ chế attention. [Mã suy luận](../../ai-sidecar/fit_classifier.py) dùng mẫu hội thoại, tokenizer và giới hạn 1.536 token của checkpoint. Hệ thống chọn token có logit cao nhất trong ba nhãn.

| Nhãn trong dữ liệu | Token | Hiển thị |
| --- | --- | --- |
| No Fit | A | Không phù hợp |
| Potential Fit | B | Có tiềm năng phù hợp |
| Good Fit | C | Phù hợp |

[Bộ dữ liệu CV–JD](https://huggingface.co/datasets/cnamuangtoun/resume-job-description-fit/tree/08978e2) được [loại trùng và chia theo CV](../../training/cv-feedback-vi/prepare-fit-data.py). Có 6.294 cặp huấn luyện và 1.693 cặp validation. Hai nhóm dưới đây phục vụ hai mục đích riêng.

1. **Theo dõi khi huấn luyện** dùng 128 cặp lấy với seed 42, gồm 77 A, 29 B và 22 C. Trong [27 checkpoint từ 900 đến 2.200](validation.csv), bước 2.000 dẫn đầu trên nhóm này với 84/128 cặp đúng.
2. **So sánh phiên bản** dùng 128 cặp khác, gồm 51 A, 35 B và 42 C. Sau khi loại CV đã dùng để train và theo dõi, [mã chọn mẫu](../../ai-sidecar/scripts/evaluate_fit.py) ưu tiên các tin chưa xuất hiện khi train và lấy phần còn lại với seed 2026. Hai lần đánh giá T4 và CPU dùng cùng thứ tự nhãn và cùng chuỗi token đầu vào, đã đối chiếu bằng SHA-256.

## So sánh trên T4 với lượng tử hóa NF4

| Bước | Đúng / 128 | Accuracy | Macro-F1 | Recall A | Recall B | Recall C |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1.850** | **92** | **71,88%** | 0,7024 | 68,63% | 51,43% | 92,86% |
| 2.000 | 86 | 67,19% | 0,6576 | 68,63% | 48,57% | 80,95% |
| 2.050 | 90 | 70,31% | 0,6897 | 62,75% | 54,29% | 92,86% |
| 2.100 | 89 | 69,53% | 0,6878 | 68,63% | 60,00% | 78,57% |
| 2.150 | 90 | 70,31% | 0,7008 | 64,71% | 71,43% | 76,19% |
| 2.200 | 91 | 71,09% | **0,7050** | 64,71% | 62,86% | 85,71% |

Theo [kết quả T4](comparison-t4-1850-2200.json), bước 1.850 đúng nhiều hơn bước 2.200 một cặp. Bước 2.200 có macro-F1 cao hơn và nhận ra 22/35 cặp B, so với 18/35 ở bước 1.850. Chênh lệch nhỏ và tùy thuộc tiêu chí chọn model.

## Kiểm thử checkpoint 1.850 trên CPU

[Kết quả CPU Colab](cpu-reference-1850.json) có macro-F1 **0,6954**. Mỗi hàng trong ma trận là nhãn gốc, mỗi cột là dự đoán. Luôn chọn nhãn đông nhất A sẽ đúng 51/128 cặp (39,84%).

| Nhãn gốc | Dự đoán A | Dự đoán B | Dự đoán C | Recall |
| --- | ---: | ---: | ---: | ---: |
| A | 34 | 8 | 9 | 66,67% |
| B | 3 | 18 | 14 | 51,43% |
| C | 2 | 1 | 39 | 92,86% |

Điểm yếu rõ nhất là phân biệt tiềm năng với phù hợp. Trong 35 cặp B, model xếp 14 cặp sang C. Tập so sánh có 47 CV và 85 mô tả công việc. Chỉ một cặp chứa mô tả chưa thấy khi train. Tập này đã được dùng để chọn phiên bản nên cần đánh giá thêm trên các công việc mới và dữ liệu tiếng Việt có nhãn độc lập trước khi suy rộng kết quả.

## Minh họa trong NexCV

Tin mẫu *Node.js Backend Developer* và hồ sơ [DOCX](../../backend/test/fixtures/resume.docx) hoặc [PDF](../../backend/test/fixtures/resume.pdf) cho kết quả **Có tiềm năng phù hợp**. Bộ chấm CV cho 63/100, hạng C. Qwen phân loại mức độ phù hợp, còn NestJS tính điểm và tạo nhận xét. Hai chỉ số độc lập. Dự đoán chỉ hỗ trợ người xem xét hồ sơ.

[Ảnh màn hình ứng viên](candidate.png) · [Ảnh màn hình nhà tuyển dụng](employer.png)

## Kiểm tra lại

Sau khi [cài môi trường Python](../../ai-sidecar/README.md), chạy từ thư mục gốc. Lệnh đầu kiểm tra tokenizer, trọng số adapter và tính lại chỉ số từ các nhãn đã lưu. Lệnh thứ hai chạy ba model thật trên dữ liệu giả lập.

```bash
(cd ai-sidecar && .venv/bin/python -m unittest discover -s tests -p test_fit.py)
ai-sidecar/.venv/bin/python ai-sidecar/scripts/verify_models.py --fit
```

Để tự đo lại trên CPU, dùng [hai CSV nguồn](../../training/cv-feedback-vi/download-data.sh) và tạo `fit.jsonl` theo hướng dẫn huấn luyện. Lệnh có `--inputs-only` chỉ kiểm tra dữ liệu và chuỗi token. Bỏ cờ này để chạy suy luận trên cả 128 cặp.

```bash
python3 training/cv-feedback-vi/prepare-fit-data.py
ai-sidecar/.venv/bin/python ai-sidecar/scripts/evaluate_fit.py \
  --data training/cv-feedback-vi/data/cv-jd/fit.jsonl --inputs-only
```
