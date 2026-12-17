"""
NexCV AI Sidecar — Python FastAPI
==================================
Cung cấp các khả năng AI chạy cục bộ:

1. /analyze  → Phân tích toàn diện CV:
   - Semantic Similarity (all-MiniLM-L6-v2): đo độ khớp CV-JD theo ngữ nghĩa
   - Skill NER (yashpwr/resume-ner-bert-v2): trích xuất kỹ năng thực sự
   - Trả về điểm thành phần để NestJS blend vào pipeline

2. /fit      → Phân loại mức phù hợp CV–JD bằng Qwen và LoRA
3. /health   → Kiểm tra trạng thái sidecar và model

Port: 8001 (NestJS ở 3000, Frontend ở 5173)
"""

import asyncio
import logging
import os
import re
import time
import unicodedata
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal, Optional

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from chunking import chunks, sample_sections
from model_sources import EMBEDDING, FIT_ARCHIVE, FIT_STEP, NER, QWEN, snapshot

# ─── Logging ────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("nexcv-ai-sidecar")

# ─── Global Model References ─────────────────────────────────────────────────
os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
inference_lock = asyncio.Lock()
fit_lock = asyncio.Lock()
fit_classifier = None
fit_status = "unavailable"
embedding_model = None   # sentence-transformers/all-MiniLM-L6-v2
ner_pipeline = None      # yashpwr/resume-ner-bert-v2


# ─── Model Loading ───────────────────────────────────────────────────────────
def load_models():
    global embedding_model, ner_pipeline, fit_status

    # 1. Embedding model (nhẹ nhất, load trước)
    logger.info("🔄 Đang tải Embedding model: sentence-transformers/all-MiniLM-L6-v2 ...")
    try:
        from sentence_transformers import SentenceTransformer
        embedding_model = SentenceTransformer(
            snapshot(EMBEDDING),
            device="cpu",
        )
        logger.info("✅ Embedding model loaded. Embedding dim: 384")
    except Exception as e:
        logger.error(f"❌ Lỗi tải Embedding model: {e}")
        embedding_model = None

    # 2. NER model (nặng hơn, load sau)
    logger.info("🔄 Đang tải NER model: yashpwr/resume-ner-bert-v2 ...")
    try:
        from transformers import pipeline as hf_pipeline
        ner_pipeline = hf_pipeline(
            "ner",
            model=snapshot(NER),
            aggregation_strategy="simple",
            device=-1,  # CPU
        )
        logger.info("✅ NER model loaded")
    except Exception as e:
        logger.error(f"❌ Lỗi tải NER model: {e}")
        ner_pipeline = None

    # Check the pinned files without allocating Qwen for general CV scoring.
    try:
        base = Path(snapshot(QWEN))
        files = (FIT_ARCHIVE, base / "config.json", base / "model.safetensors")
        fit_status = "ready" if all(p.is_file() for p in files) else "unavailable"
    except Exception:
        fit_status = "unavailable"
    logger.info("Qwen LoRA step=%d state=%s", FIT_STEP, fit_status)


# ─── Lifespan (startup/shutdown) ─────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("=" * 60)
    logger.info("🚀 NexCV AI Sidecar đang khởi động...")
    logger.info("=" * 60)
    load_models()
    logger.info("=" * 60)
    logger.info("Đã kiểm tra các model")
    logger.info("=" * 60)
    yield
    logger.info("🛑 AI Sidecar đang tắt...")


# ─── FastAPI App ──────────────────────────────────────────────────────────────
app = FastAPI(
    title="NexCV AI Sidecar",
    description="Semantic similarity, skill extraction and CV–JD classification",
    version="2.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── Schemas ──────────────────────────────────────────────────────────────────
class AnalyzeRequest(BaseModel):
    cv_text: str
    jd_text: Optional[str] = None      # Job Description (optional)
    target_role: Optional[str] = None
    include_ner: bool = True
    required_skills: list[str] = Field(default_factory=list)
    skill_aliases: dict[str, list[str]] = Field(default_factory=dict)


class FitRequest(BaseModel):
    cv_text: str = Field(min_length=1, max_length=200_000)
    jd_text: str = Field(min_length=1, max_length=100_000)


class FitResponse(BaseModel):
    label: Literal["A", "B", "C"]
    checkpoint: int
    truncated: bool


class SkillEntity(BaseModel):
    word: str
    entity_group: str
    score: float


Status = Literal["success", "skipped", "unavailable", "error"]


class Processing(BaseModel):
    cv_chunks: int
    jd_chunks: int
    ner_chunks: int
    duration_ms: int
    truncated: bool


class AnalyzeResponse(BaseModel):
    semantic_score: Optional[float]
    semantic_score_100: Optional[float]
    semantic_model: str
    semantic_status: Status
    extracted_skills: list[str]
    extracted_entities: list[SkillEntity]
    ner_model: str
    ner_status: Status
    skill_match_score: Optional[float]
    top_missing_skills: list[str]
    embedding_available: bool
    ner_available: bool
    processing: Processing


# Từ khóa tối thiểu cho từng role (dùng để tính skill_match_score)
ROLE_REQUIRED_SKILLS = {
    "mobile": [
        "react native", "flutter", "dart", "swift", "kotlin",
        "android", "ios", "mobile", "expo", "xcode",
    ],
    "frontend": [
        "react", "vue", "angular", "javascript", "typescript",
        "html", "css", "tailwind", "next.js", "webpack",
    ],
    "backend": [
        "nodejs", "python", "java", "spring",
        "nestjs", "express", "fastapi", "django", "rest api",
    ],
    "fullstack": [
        "react", "nodejs", "typescript", "rest api", "database",
        "docker", "git", "sql", "nosql", "api",
    ],
    "data": [
        "python", "machine learning", "deep learning", "pytorch",
        "tensorflow", "pandas", "scikit-learn", "sql", "data analysis",
    ],
    "security": [
        "siem", "soc", "incident response", "access control", "iam",
        "risk assessment", "iso 27001", "compliance", "network security",
    ],
    "tester": [
        "test case", "regression testing", "test plan", "selenium",
        "postman", "api testing", "jira", "cypress", "playwright",
    ],
    "devops": [
        "docker", "kubernetes", "ci/cd", "aws", "linux",
        "terraform", "ansible", "jenkins", "git", "shell",
    ],
}


ANCHOR = ("Professional work experience skills education programming software "
          "development projects achievements certifications technical skills "
          "communication teamwork")
BATCH_SIZE = 4


def semantic_similarity(cv, jd):
    # Encoding on the model's normalized space makes the dot product cosine.
    vectors = embedding_model.encode(
        [part.text for part in cv] + ([part.text for part in jd] or [ANCHOR]),
        batch_size=BATCH_SIZE, normalize_embeddings=True, show_progress_bar=False,
    )
    similarities = vectors[len(cv):] @ vectors[:len(cv)].T
    if not np.isfinite(similarities).all():
        raise ValueError("non-finite embedding")
    if jd:
        result = np.average(similarities.max(axis=1), weights=[part.tokens for part in jd])
        return float(np.clip(result, 0, 1))
    result = np.average(similarities[0], weights=[part.tokens for part in cv])
    return float(np.clip(result * 2, 0.3, 1))


def normalize(skill):
    return re.sub(r"\s+", " ", skill.casefold().strip())


def skill_match(cv_text, skills, required, aliases):
    """Match whole terms, including punctuation in names such as C++ and .NET."""
    aliases = {normalize(key): forms for key, forms in aliases.items()}
    lookup = {normalize(alt): key for key, forms in aliases.items() for alt in forms}

    def canonical(skill):
        term = normalize(skill)
        return lookup.get(term, term)

    criteria = list(dict.fromkeys(canonical(s) for s in required if s.strip()))
    found = {canonical(s) for s in skills if s.strip()}
    if not criteria:
        return sorted(found), None, []
    text = normalize(cv_text)
    for skill in criteria:
        for term in [skill, *aliases.get(skill, [])]:
            if term and re.search(r"(?<![\w.])" + re.escape(normalize(term)) + r"(?!\w)", text):
                found.add(skill)
                break
    missing = [s for s in criteria if s not in found]
    return sorted(found), 100 * (len(criteria) - len(missing)) / len(criteria), missing[:5]


def extract_skills(parts):
    batches = ner_pipeline([part.text for part in parts], batch_size=BATCH_SIZE)
    if len(batches) != len(parts):
        raise ValueError("incomplete NER response")
    entities = {}
    skills = set()
    for part, batch in zip(parts, batches):
        for ent in batch:
            group = ent.get("entity_group", "")
            score = float(ent["score"])
            if "skill" not in group.casefold() or not 0.6 <= score <= 1:
                continue
            # Use source offsets to preserve punctuation, case and Vietnamese accents.
            start, end = ent["start"], ent["end"]
            if ((start and part.text[start - 1].isalnum() and part.text[start].isalnum())
                    or (end < len(part.text) and part.text[end - 1].isalnum() and part.text[end].isalnum())):
                continue
            word = part.text[start:end].strip()
            key = normalize(word)
            if not key or (key in entities and score <= entities[key].score):
                continue
            entities[key] = SkillEntity(word=word, entity_group=group, score=round(score, 4))
            raw = re.sub(r"^(?:technical skills|skills|kỹ năng)\s*:?\s+", "", word, flags=re.I)
            for skill in re.split(r"[,|•·;\n]|\s+(?:and|và|/)\s+", raw.casefold()):
                if 1 < len(skill.strip()) <= 40:
                    skills.add(skill.strip())
    return skills, list(entities.values())


def analyze_document(req: AnalyzeRequest):
    started = time.monotonic()
    full_cv = unicodedata.normalize("NFC", req.cv_text)
    full_jd = unicodedata.normalize("NFC", req.jd_text or "").strip()
    cv = sample_sections(full_cv, 20000)
    jd = sample_sections(full_jd, 10000)
    cv_parts, jd_parts, ner_parts = [], [], []
    semantic_status = ner_status = "unavailable"
    semantic = skill_score = None
    skills, entities, missing = [], [], []
    if embedding_model is not None:
        try:
            limit = min(224, embedding_model.max_seq_length)
            cv_parts = chunks(cv, embedding_model.tokenizer, limit)
            if jd:
                jd_parts = chunks(jd, embedding_model.tokenizer, limit)
            semantic = semantic_similarity(cv_parts, jd_parts)
            semantic_status = "success"
        except Exception as error:
            logger.warning("Semantic inference failed (%s)", type(error).__name__)
            semantic_status = "error"
    if not req.include_ner:
        ner_status = "skipped"
    elif ner_pipeline is not None:
        try:
            ner_parts = chunks(cv, ner_pipeline.tokenizer, 384)
            extracted, entities = extract_skills(ner_parts)
            required = req.required_skills or ROLE_REQUIRED_SKILLS.get((req.target_role or "").lower(), [])
            skills, skill_score, missing = skill_match(cv, extracted, required, req.skill_aliases)
            ner_status = "success" if skill_score is not None else "skipped"
        except Exception as error:
            logger.warning("NER inference failed (%s)", type(error).__name__)
            ner_status = "error"
    processing = Processing(
        cv_chunks=len(cv_parts), jd_chunks=len(jd_parts), ner_chunks=len(ner_parts),
        truncated=full_cv != cv or full_jd != jd,
        duration_ms=round((time.monotonic() - started) * 1000),
    )
    logger.info("semantic=%s ner=%s %s", semantic_status, ner_status, processing)
    return AnalyzeResponse(
        semantic_score=semantic, semantic_score_100=semantic * 100 if semantic is not None else None,
        semantic_status=semantic_status, semantic_model=EMBEDDING, ner_status=ner_status,
        ner_model=NER, extracted_skills=skills, extracted_entities=entities[:30],
        skill_match_score=skill_score, top_missing_skills=missing,
        embedding_available=embedding_model is not None,
        ner_available=ner_pipeline is not None, processing=processing,
    )


@app.get("/health")
async def health():
    return {
        "status": "ok" if embedding_model is not None and ner_pipeline is not None else "degraded",
        "embedding_model": "loaded" if embedding_model is not None else "not loaded",
        "ner_model": "loaded" if ner_pipeline is not None else "not loaded",
        "fit_model": fit_status,
        "fit_checkpoint": FIT_STEP,
        "version": app.version,
    }


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    if len(req.cv_text.strip()) < 50:
        raise HTTPException(status_code=400, detail="CV cần ít nhất 50 ký tự.")
    async with inference_lock:
        return await run_in_threadpool(analyze_document, req)


def predict_fit(req: FitRequest):
    global fit_classifier, fit_status
    if fit_classifier is None:
        fit_status = "loading"
        try:
            from fit_classifier import Classifier
            fit_classifier = Classifier()
        except Exception:
            fit_status = "error"
            raise
        fit_status = "loaded"
    return fit_classifier.predict(req.cv_text, req.jd_text)


@app.post("/fit", response_model=FitResponse)
async def fit(req: FitRequest):
    if not req.cv_text.strip() or not req.jd_text.strip():
        raise HTTPException(status_code=400, detail="Cần cả CV và mô tả công việc.")
    if fit_status in ("unavailable", "error"):
        raise HTTPException(status_code=503, detail="Chưa thể nạp mô hình phân loại CV.")
    # Avoid a backlog of CPU inferences after HTTP callers have timed out.
    if fit_lock.locked():
        raise HTTPException(status_code=503, detail="Mô hình phân loại CV đang bận.")
    async with fit_lock:
        started = time.monotonic()
        try:
            result = await run_in_threadpool(predict_fit, req)
        except Exception as error:
            logger.warning("Fit inference failed (%s)", type(error).__name__)
            raise HTTPException(status_code=500, detail="Lỗi phân loại CV.") from None
        logger.info("Fit step=%d ms=%d", FIT_STEP, (time.monotonic() - started) * 1000)
        return result


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("AI_SIDECAR_PORT", "8001")))
