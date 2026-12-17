# Đánh giá NexCV trên 40 CV giả lập

Nhận diện nghề từ CV khi không có JD đạt 40/40. Cột nghề theo JD đo việc chọn đúng bộ tiêu chí khi đã biết chức danh.

| Cấu hình | Nghề theo JD (%) | Đúng nghề > trái nghề (%) | Đủ > thiếu kỹ năng (%) | TB (ms) | P95 (ms) | Dự phòng (%) | Precision | Recall | F1 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| oldLocal | 75 | 87.5 | 100 | 3.24 | 8.71 | 100 | — | — | — |
| oldFull | 75 | 87.5 | 100 | 295.69 | 842.48 | 0 | — | — | — |
| local | 100 | 100 | 100 | 2.03 | 4.16 | 100 | — | — | — |
| semantic | 100 | 100 | 100 | 52.66 | 141.92 | 0 | — | — | — |
| full | 100 | 100 | 100 | 375.7 | 1352.6 | 0 | 1 | 0.88 | 0.94 |

Hai hàng oldLocal và oldFull được đo trước khi sửa. Ở chế độ local, tắt sidecar có chủ đích. Precision, recall và F1 đo nhận diện kỹ năng trong tập từ vựng có nhãn, bao gồm cả đối chiếu từ khóa. Mỗi nghề có một cặp so sánh. Thời gian đo cho một lượt, chưa gồm đọc file và lưu MongoDB.

## Điểm theo nhóm mẫu

| Mẫu | oldLocal | oldFull | local | semantic | full |
|---|---:|---:|---:|---:|---:|
| backend-matched | 70 | 62 | 76 | 70 | 75 |
| backend-missing | 56 | 49 | 61 | 56 | 53 |
| backend-unrelated | 26 | 18 | 36 | 29 | 25 |
| backend-junior | 66 | 59 | 68 | 63 | 69 |
| backend-long | 62 | 45 | 75 | 65 | 71 |
| frontend-matched | 69 | 66 | 77 | 74 | 78 |
| frontend-missing | 56 | 50 | 65 | 63 | 59 |
| frontend-unrelated | 21 | 17 | 35 | 31 | 27 |
| frontend-junior | 60 | 60 | 62 | 61 | 67 |
| frontend-long | 62 | 45 | 76 | 63 | 70 |
| fullstack-matched | 67 | 55 | 69 | 62 | 69 |
| fullstack-missing | 61 | 49 | 57 | 51 | 49 |
| fullstack-unrelated | 35 | 27 | 43 | 38 | 33 |
| fullstack-junior | 63 | 53 | 61 | 56 | 63 |
| fullstack-long | 59 | 43 | 67 | 59 | 66 |
| mobile-matched | 68 | 68 | 75 | 73 | 77 |
| mobile-missing | 51 | 49 | 59 | 60 | 56 |
| mobile-unrelated | 21 | 19 | 35 | 34 | 29 |
| mobile-junior | 60 | 62 | 59 | 61 | 66 |
| mobile-long | 61 | 49 | 74 | 66 | 72 |
| data-matched | 72 | 66 | 70 | 67 | 72 |
| data-missing | 61 | 53 | 61 | 57 | 54 |
| data-unrelated | 28 | 20 | 32 | 27 | 24 |
| data-junior | 68 | 64 | 64 | 62 | 68 |
| data-long | 64 | 48 | 70 | 63 | 69 |
| devops-matched | 70 | 68 | 82 | 79 | 83 |
| devops-missing | 58 | 53 | 71 | 70 | 64 |
| devops-unrelated | 40 | 36 | 56 | 54 | 48 |
| devops-junior | 61 | 62 | 65 | 66 | 71 |
| devops-long | 63 | 49 | 81 | 71 | 76 |
| tester-matched | 72 | 59 | 79 | 75 | 79 |
| tester-missing | 60 | 51 | 70 | 68 | 63 |
| tester-unrelated | 22 | 23 | 36 | 35 | 30 |
| tester-junior | 68 | 56 | 72 | 69 | 74 |
| tester-long | 64 | 49 | 78 | 70 | 75 |
| security-matched | 41 | 39 | 80 | 78 | 81 |
| security-missing | 36 | 34 | 69 | 67 | 62 |
| security-unrelated | 43 | 47 | 34 | 33 | 28 |
| security-junior | 32 | 33 | 64 | 66 | 71 |
| security-long | 33 | 29 | 79 | 71 | 76 |
