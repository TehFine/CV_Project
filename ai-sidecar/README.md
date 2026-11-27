# NexCV AI Sidecar — Python FastAPI

## Mô tả
Python sidecar chạy song song với NestJS backend, cung cấp 2 khả năng AI nâng cao từ HuggingFace:

| Model | Task | Size |
|---|---|---|
| `sentence-transformers/all-MiniLM-L6-v2` | Semantic CV-JD Similarity | ~90MB |
| `yashpwr/resume-ner-bert-v2` | Skill NER Extraction (25 entity types) | ~431MB |

## Cài đặt

```bash
cd ai-sidecar
pip install -r requirements.txt
```

## Chạy

```bash
python3 main.py
# hoặc dùng uvicorn trực tiếp:
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

## API

### GET /health
Kiểm tra trạng thái và model đã load chưa.

### POST /analyze
Phân tích CV text với 2 model HuggingFace.

```json
{
  "cv_text": "...",
  "jd_text": "... (optional)",
  "target_role": "mobile | frontend | backend | ... (optional)"
}
```

**Response:**
```json
{
  "semantic_score": 0.73,
  "semantic_score_100": 73,
  "semantic_model": "sentence-transformers/all-MiniLM-L6-v2",
  "extracted_skills": ["react native", "flutter", "dart"],
  "extracted_entities": [...],
  "ner_model": "yashpwr/resume-ner-bert-v2",
  "skill_match_score": 80,
  "top_missing_skills": ["swift", "kotlin"],
  "embedding_available": true,
  "ner_available": true
}
```

## Lưu ý

- Models được cache tại `ai-sidecar/models_cache/` sau lần tải đầu tiên
- Nếu sidecar không chạy, NestJS backend vẫn hoạt động bình thường (graceful fallback)
- Port: **8001** (NestJS: 3000, Frontend: 5173)
