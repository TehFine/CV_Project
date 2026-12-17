# Fine-tune model nhận xét CV bằng tiếng Việt

Notebook dùng QLoRA 4-bit để fine-tune [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct). Với `fit.jsonl`, tác vụ `fit` dự đoán một nhãn A, B hoặc C cho mỗi cặp CV và mô tả công việc. NexCV dùng [adapter bước 1.850](../../ai-sidecar/checkpoints/fit-1850/adapter-step-1850.zip). Xem [bảng so sánh checkpoint](../../evaluation/fit/README.md) và [hướng dẫn chạy trên CPU](../../ai-sidecar/README.md).

Tác vụ `assessment` trong notebook dùng dữ liệu có nhận xét tiếng Việt và bằng chứng trích từ CV. Adapter phân loại đang dùng trong ứng dụng chỉ học tác vụ `fit`.

## Chạy trên Google Colab

### Chạy từ terminal

Từ thư mục gốc dự án, xác thực lần đầu bằng `uvx --from google-colab-cli==0.8.1 colab sessions`. Mở link Google và nhập mã xác thực vào terminal khi CLI yêu cầu.

```bash
training/cv-feedback-vi/run-colab.sh prepare
training/cv-feedback-vi/run-colab.sh train
```

`prepare` tạo hoặc dùng lại runtime T4, gắn Google Drive rồi chuyển `fit.jsonl` và ZIP adapter đã lưu lên runtime. Khi Google mở trang cấp quyền gắn Drive, bấm cho phép rồi tiếp tục theo lời nhắc trên terminal. Script kiểm tra SHA-256 và bỏ qua lần chuyển nếu runtime đã có đúng tệp.

`train` thực hiện lại bước chuẩn bị khi cần rồi chạy trực tiếp notebook của dự án. Mặc định, nó chạy thêm 200 bước cho đợt cân bằng A/B/C trong `fit-balanced-01`. Drive giữ checkpoint để nối tiếp. Bản notebook có kết quả, log, ZIP và `trainer_state.json` được lưu trong `outputs/colab-cli/run-…/`. Dùng `NEXCV_COLAB_STEPS` để đổi số bước mỗi đợt hoặc `NEXCV_COLAB_RUN_NAME` để mở một đợt riêng. Chạy một phiên train cho mỗi thư mục trên Drive.

Dùng `run-colab.sh status` để kiểm tra runtime và `run-colab.sh stop` khi muốn giải phóng GPU.

### Chạy nền và báo kết quả về Codex

```bash
training/cv-feedback-vi/run-colab-background.sh <UUID-cuộc-trò-chuyện-Codex>
```

Khi chạy từ chính phiên Codex, script tự dùng `CODEX_THREAD_ID` nếu bạn bỏ UUID. Script khởi động một job `systemd --user` và trả quyền điều khiển terminal ngay. Khi tải xong kết quả hoặc gặp lỗi, job ghi `exit-code` ở thư mục kết quả và gửi một tin nhắn vào đúng cuộc trò chuyện qua `codex queue --resume`. Codex sẽ đọc chỉ số hoặc log lỗi, rồi báo lại. Kết quả gửi được ghi ở `notification.log`.

Lần đầu cần hoàn tất `run-colab.sh prepare` tương tác để runtime có quyền gắn Drive. Job nền cần máy local, phiên `systemd --user` và mạng tiếp tục hoạt động. Có thể đóng cửa sổ chat nếu daemon Codex vẫn chạy. Xem tiến độ trong `job.log` ở đường dẫn script in ra.

Để nối nhiều đợt, chạy `run-colab.sh prepare` rồi chỉ định thư mục Drive đã có checkpoint đầu và mốc dừng.

```bash
NEXCV_COLAB_RUN_NAME=fit-balanced-from900-to2000-01 \
  bash training/cv-feedback-vi/run-colab-chain.sh 900 2000
```

Chuỗi chạy từng lượt tối đa 200 bước và giữ các checkpoint cách nhau 50 bước. Sau khi xác minh `trainer_state.json` của lượt vừa xong, worker gửi thông báo và tự chạy lượt kế tiếp. `chain.log` và `jobs.tsv` ghi tiến độ chung. Nếu một lượt lỗi, chuỗi báo lại để kiểm tra checkpoint đã lưu và kết nối runtime trước khi nối tiếp.

### Chạy từ trình duyệt

1. Mở [Google Colab](https://colab.research.google.com/), chọn **Upload notebook** và tải `train.ipynb` lên.
2. Chọn **Runtime → Change runtime type → GPU**. Notebook dùng cấu hình mặc định tương thích với GPU T4.
3. Chọn **Run all**. Cấu hình mặc định dùng `fit.jsonl`, nạp ZIP adapter từ lần chạy trước và train thêm 200 bước. Cấp quyền gắn Google Drive khi được hỏi.
4. Checkpoint và ZIP adapter mới được lưu trong `MyDrive/cv-feedback-vi/fit-01/`. Đặt `RUN_COMPARISON = True` khi muốn xem hai nhóm kết quả **Qwen gốc** và **Qwen + adapter** trên cùng các mẫu validation.

Để so sánh mốc 200 và 400 trước khi train tiếp, đặt `COMPARE_FIT_CHECKPOINTS = True` rồi chọn **Run all**. Cấu hình này tự bật chế độ chỉ đánh giá. Khi được hỏi, tải `fit.jsonl` và chọn cả hai tệp `adapter-step-200.zip`, `adapter-step-400.zip` trong thư mục `adapters/`. Ô cuối in accuracy, macro-F1, số đúng theo nhãn, ma trận nhầm lẫn và kết quả theo độ dài đầu vào cho Qwen gốc và cả hai adapter trên cùng tập validation cố định.

Nếu cả hai adapter nghiêng về một nhãn, thử một đợt cân bằng bằng cách đặt `COMPARE_FIT_CHECKPOINTS = False` và `BALANCE_FIT_TRAIN = True`. Giữ `START_FROM_ADAPTER = True`, rồi tải `fit.jsonl` và `adapter-step-400.zip` khi được hỏi. Notebook chỉ lấy mẫu bổ sung từ tập train, dùng cùng 128 mẫu validation để đối chiếu và lưu vào `MyDrive/cv-feedback-vi/fit-balanced-01/`. Mỗi mốc validation của tác vụ `fit` ghi thêm `eval_accuracy`, `eval_macro_f1` và `eval_recall_A/B/C`.

Để chỉ so sánh một ZIP adapter đã có, đặt `REUSE_ADAPTER = True`, `START_FROM_ADAPTER = False`, `TRAIN_STEPS_PER_RUN = 0` và `RUN_COMPARISON = True`. Chọn dữ liệu cùng tác vụ với adapter khi notebook hỏi.

Để chạy thử bằng 12 mẫu giả lập, đặt `DATA_PATH = Path("/content/sample.jsonl")`, tắt `START_FROM_ADAPTER` và đặt `TRAIN_STEPS_PER_RUN = 0`. Tải `sample.jsonl` khi được hỏi.

Ô so sánh báo riêng số đầu ra đọc được trực tiếp như JSON, số trích dẫn khớp nguyên văn và MAE điểm. Nếu đầu ra bọc trong khối Markdown, notebook vẫn đọc phần JSON bên trong để tính điểm và kiểm tra trích dẫn. Ngôn ngữ và nội dung nhận xét được đối chiếu từ dự đoán in ra.

Nếu đã chạy bản notebook cũ và gặp xung đột `huggingface-hub` hoặc `fsspec`, hãy tải về các tệp cần giữ trong bảng **Files**. Sau đó chọn **Runtime → Disconnect and delete runtime** để tạo phiên sạch, mở bản notebook mới và chạy lại.

## Huấn luyện nhiều đợt trên Google Drive

1. Đặt `REUSE_ADAPTER = False` và chọn số bước cho mỗi đợt trong `TRAIN_STEPS_PER_RUN`. Dùng tập train có nhãn trước khi tăng số bước. Bộ mẫu nhỏ chỉ dùng để kiểm tra quy trình.
2. Nếu bạn đã tải ZIP adapter từ lần chạy trước, đặt thêm `START_FROM_ADAPTER = True` và tải ZIP lên khi notebook yêu cầu. Lần này lấy trọng số từ ZIP và khởi tạo lại optimizer. Nếu bắt đầu với Qwen gốc, dùng `START_FROM_ADAPTER = False`.
3. Chọn **Run all** và cấp quyền gắn Google Drive. Notebook lưu checkpoint trong thư mục `checkpoints/` dưới `DRIVE_RUN_DIR` theo chu kỳ `CHECKPOINT_EVERY` và ở cuối đợt. ZIP mới nằm trực tiếp trong `DRIVE_RUN_DIR`.
4. Chạy lại notebook với cùng `DRIVE_RUN_DIR`, dữ liệu và cấu hình để tự nạp checkpoint mới nhất đầy đủ và train thêm. Dùng một phiên train cho mỗi thư mục chạy. Colab có thể dừng phiên, nên phần tiến độ sau checkpoint gần nhất có thể mất.
5. Khi có thêm dữ liệu, tạo một `DRIVE_RUN_DIR` mới, đặt `START_FROM_ADAPTER = True` và chọn ZIP từ đợt trước. Trộn mẫu mới đã duyệt với một phần mẫu cũ, đồng thời giữ riêng tập kiểm thử để so sánh các phiên bản.

## Chuẩn bị dữ liệu của bạn

### Các bộ dữ liệu công khai đã tải

Thư mục `data/` chứa các tệp nguồn bên dưới. Có thể tải lại bằng `bash training/cv-feedback-vi/download-data.sh` từ thư mục gốc dự án.

| Tệp trong `data/` | Nội dung |
| --- | --- |
| `cv-jd/train.csv`, `cv-jd/test.csv` | [Resume–Job Description Fit](https://huggingface.co/datasets/cnamuangtoun/resume-job-description-fit), 6.241 dòng train và 1.759 dòng test. Các cột gồm CV, JD và nhãn `No Fit`, `Potential Fit` hoặc `Good Fit`. |
| `resume-ner/yashpwr.parquet` | [Dữ liệu công khai của tác giả bản NER đời trước](https://huggingface.co/datasets/yashpwr/resume-ner-training-data), 22.855 dòng theo Hugging Face. Tệp công khai có cột hội thoại `messages`. Bộ 22.542 mẫu của [bản v2](https://huggingface.co/yashpwr/resume-ner-bert-v2/commit/186f1b11610c13849e73ad9432a3e4d6ba6c2db6) được mô tả theo các nguồn thành phần. |
| `resume-ner/mehyaar-annotations.zip`, `resume-ner/dataturks.jsonl` | 5.029 JSON gán nhãn kỹ năng IT từ [Mehyaar](https://huggingface.co/datasets/Mehyaar/Annotated_NER_PDF_Resumes) và 200 CV gán nhãn thực thể từ tệp công khai trong [repo DataTurks](https://github.com/DataTurks-Engg/Entity-Recognition-In-Resumes-SpaCy/blob/master/traindata.json). |
| `resume-ner/resume-corpus.zip` | 349 mẫu gán nhãn thực thể từ [Resume Corpus Dataset](https://github.com/vrundag91/Resume-Corpus-Dataset), khớp quy mô của nguồn Resume-Corpus được ghi trong model card v2. |
| `minilm/data_config.json`, `minilm/all-nli-train.parquet` | [Cấu hình lấy mẫu MiniLM](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/blob/main/data_config.json) và [bản công khai của một nguồn thành phần AllNLI](https://huggingface.co/datasets/sentence-transformers/all-nli/tree/main/pair-class). Model card liệt kê hơn 1,17 tỷ cặp văn bản từ nhiều nguồn. |

Bộ CV–JD có **476 CV trùng nguyên văn giữa hai tệp CSV**. Script `prepare-fit-data.py` gộp hai nguồn, bỏ bản sao và các cặp có nhãn mâu thuẫn, rồi chia lại theo nhóm CV. Tập validation kiểm tra trên CV chưa thấy trong train. Một số JD có thể xuất hiện ở cả hai tập.

### Train adapter với 8.000 cặp CV–JD

1. Tệp `data/cv-jd/fit.jsonl` đã được tạo từ hai CSV. Nó có 6.294 cặp train và 1.693 cặp validation. Để tạo lại, chạy `python3 training/cv-feedback-vi/prepare-fit-data.py`.
2. Trên Colab, mở notebook mới nhất và dùng GPU. Cấu hình mặc định chọn `fit.jsonl`, bắt đầu từ ZIP adapter cũ, dùng thư mục Drive `fit-01`, train 200 bước mỗi đợt và lưu checkpoint mỗi 50 bước.
3. Notebook tự chọn tác vụ `fit` và lưu checkpoint trên Drive. Với cấu hình mặc định tích lũy 4 mẫu mỗi bước, 200 bước là một phần của một lượt qua tập train. Chạy lại cùng dữ liệu và thư mục để train tiếp. Notebook dùng tối đa 128 mẫu validation chọn cố định theo seed để giảm thời gian đo. Đặt `RUN_COMPARISON = True` khi muốn xem accuracy của Qwen gốc và bản adapter trên cùng các mẫu đó. Notebook ưu tiên phần đầu và giữ một đoạn cuối khi cần rút gọn đầu vào dài.
4. Nhãn gốc dạy model phân biệt ba mức phù hợp và được mã hóa bằng A, B, C. Để fine-tune đầu ra nhận xét tiếng Việt, cần một đợt tiếp theo với dữ liệu `assessment` đã được duyệt. Dùng thư mục Drive mới và ZIP adapter vừa huấn luyện làm điểm khởi đầu.

### Định dạng đưa vào notebook

Mỗi dòng JSONL chứa `split` (`train` hoặc `validation`), `cv_text`, `jd_text` và `assessment`. Trong `assessment`, dùng `score` là số nguyên từ 0 đến 100, cùng ba danh sách chuỗi `strengths`, `gaps`, `evidence`. Mọi trích dẫn trong `evidence` phải xuất hiện nguyên văn trong `cv_text`. Dùng danh sách rỗng khi dữ liệu không có nội dung tương ứng.

Gán điểm dựa trên yêu cầu trong JD và bằng chứng trong CV. Có thể bắt đầu với các mốc 0–24 (ít bằng chứng liên quan), 25–49 (đáp ứng một phần nhỏ), 50–74 (đáp ứng một số yêu cầu chính) và 75–100 (đáp ứng phần lớn hoặc toàn bộ yêu cầu). Viết nhận xét bằng tiếng Việt và diễn đạt phần thiếu dưới dạng “CV chưa nêu…”. Ẩn thông tin liên hệ trước khi tải CV thật lên Colab.

Giữ các biến thể của cùng một CV hoặc JD trong cùng một tập. Dùng mẫu validation có CV tiếng Anh và tiếng Việt, với nhận xét tiếng Việt đã được người đánh giá duyệt. Notebook kiểm tra cấu trúc JSON, tính sai số tuyệt đối trung bình (MAE) của điểm trên đầu ra hợp lệ và hiển thị dự đoán để bạn kiểm tra ngôn ngữ nhận xét và đối chiếu bằng chứng. Với dữ liệu thật, điều chỉnh cấu hình và dành thêm một tập kiểm thử độc lập trước khi dùng model.
