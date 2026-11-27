"""
NexCV AI Sidecar — Python FastAPI
==================================
Cung cấp 2 khả năng AI nâng cao được tích hợp từ HuggingFace:

1. /analyze  → Phân tích toàn diện CV:
   - Semantic Similarity (all-MiniLM-L6-v2): đo độ khớp CV-JD theo ngữ nghĩa
   - Skill NER (yashpwr/resume-ner-bert-v2): trích xuất kỹ năng thực sự
   - Trả về điểm thành phần để NestJS blend vào pipeline

2. /health   → Kiểm tra trạng thái sidecar + model đã load chưa

Port: 8001 (NestJS ở 3000, Frontend ở 5173)
"""

import os
import logging
import numpy as np
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ─── Logging ────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("nexcv-ai-sidecar")

# ─── Global Model References ─────────────────────────────────────────────────
embedding_model = None   # sentence-transformers/all-MiniLM-L6-v2
ner_pipeline = None      # yashpwr/resume-ner-bert-v2


# ─── Model Loading ───────────────────────────────────────────────────────────
def load_models():
    global embedding_model, ner_pipeline

    # 1. Embedding model (nhẹ nhất, load trước)
    logger.info("🔄 Đang tải Embedding model: sentence-transformers/all-MiniLM-L6-v2 ...")
    try:
        from sentence_transformers import SentenceTransformer
        embedding_model = SentenceTransformer(
            "sentence-transformers/all-MiniLM-L6-v2",
            cache_folder=os.path.join(os.path.dirname(__file__), "models_cache"),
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
            model="yashpwr/resume-ner-bert-v2",
            aggregation_strategy="simple",
            device=-1,  # CPU
            model_kwargs={
                "cache_dir": os.path.join(os.path.dirname(__file__), "models_cache")
            },
        )
        logger.info("✅ NER model loaded (25 entity types, F1=90.87%)")
    except Exception as e:
        logger.error(f"❌ Lỗi tải NER model: {e}")
        ner_pipeline = None


# ─── Lifespan (startup/shutdown) ─────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("=" * 60)
    logger.info("🚀 NexCV AI Sidecar đang khởi động...")
    logger.info("=" * 60)
    load_models()
    logger.info("=" * 60)
    logger.info("✅ AI Sidecar sẵn sàng tại http://localhost:8001")
    logger.info("=" * 60)
    yield
    logger.info("🛑 AI Sidecar đang tắt...")


# ─── FastAPI App ──────────────────────────────────────────────────────────────
app = FastAPI(
    title="NexCV AI Sidecar",
    description="HuggingFace-powered AI engine: Semantic Similarity + NER Skill Extraction",
    version="1.0.0",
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
    target_role: Optional[str] = None  # e.g. "mobile", "frontend"


class SkillEntity(BaseModel):
    word: str
    entity_group: str
    score: float


class AnalyzeResponse(BaseModel):
    # Semantic similarity (embedding)
    semantic_score: float              # 0.0–1.0 cosine similarity vs JD
    semantic_score_100: int            # 0–100 normalized
    semantic_model: str

    # Skill extraction (NER)
    extracted_skills: list[str]        # ["react native", "flutter", "dart", ...]
    extracted_entities: list[SkillEntity]  # full NER output
    ner_model: str

    # Combined insight
    skill_match_score: int             # 0–100 based on role keywords vs extracted
    top_missing_skills: list[str]      # skills missing for target role

    # Model availability
    embedding_available: bool
    ner_available: bool


# ─── Helpers ─────────────────────────────────────────────────────────────────
def cosine_similarity_manual(a: list[float], b: list[float]) -> float:
    """Tính cosine similarity giữa 2 vectors."""
    a_arr = np.array(a)
    b_arr = np.array(b)
    dot = np.dot(a_arr, b_arr)
    norm_a = np.linalg.norm(a_arr)
    norm_b = np.linalg.norm(b_arr)
    if norm_a == 0 or norm_b == 0:
        return 0.0
    return float(dot / (norm_a * norm_b))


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
        "node", "nodejs", "python", "java", "spring",
        "nestjs", "express", "fastapi", "django", "rest api",
    ],
    "fullstack": [
        "react", "node", "typescript", "rest api", "database",
        "docker", "git", "sql", "nosql", "api",
    ],
    "data": [
        "python", "machine learning", "deep learning", "pytorch",
        "tensorflow", "pandas", "scikit-learn", "sql", "data analysis",
    ],
    "devops": [
        "docker", "kubernetes", "ci/cd", "aws", "linux",
        "terraform", "ansible", "jenkins", "git", "shell",
    ],
}


def compute_semantic_score(cv_text: str, jd_text: Optional[str]) -> tuple[float, str]:
    """Tính điểm semantic similarity giữa CV và JD bằng embedding model."""
    if embedding_model is None:
        return 0.5, "unavailable"  # neutral fallback

    try:
        if jd_text and len(jd_text.strip()) > 20:
            # Có JD → tính similarity CV vs JD (chuẩn nhất)
            embeddings = embedding_model.encode([cv_text[:2000], jd_text[:2000]])
            score = cosine_similarity_manual(embeddings[0].tolist(), embeddings[1].tolist())
            return max(0.0, min(1.0, score)), "sentence-transformers/all-MiniLM-L6-v2"
        else:
            # Không có JD → đo tính cohesion nội dung CV với role keywords
            # Dùng role-agnostic "professional CV" anchor text để so sánh
            anchor = (
                "Professional work experience skills education programming "
                "software development projects achievements certifications "
                "technical skills communication teamwork"
            )
            embeddings = embedding_model.encode([cv_text[:2000], anchor])
            raw_sim = cosine_similarity_manual(embeddings[0].tolist(), embeddings[1].tolist())
            # Scale lên: CV chuyên nghiệp thường có sim ~0.25-0.45 với anchor này
            # Map: 0.2→50, 0.35→70, 0.5→90
            score = min(raw_sim * 2.0, 1.0)  # scale x2
            return max(0.3, min(1.0, score)), "sentence-transformers/all-MiniLM-L6-v2"

    except Exception as e:
        logger.error(f"Lỗi tính semantic score: {e}")
        return 0.5, "error"


def extract_skills_ner(cv_text: str) -> tuple[list[str], list[dict]]:
    """Trích xuất skills từ CV text bằng NER model.
    
    Xử lý 2 đoạn: đầu CV (tên, summary, skills) + phần skills/projects
    để tăng coverage. Post-process long entity strings bằng delimiter split.
    """
    if ner_pipeline is None:
        return [], []

    try:
        # Lấy 2 chunk: đầu CV (summary + skills) và phần giữa (projects + experience)
        chunk1 = cv_text[:1500]
        chunk2 = cv_text[1500:3000] if len(cv_text) > 1500 else ""
        
        chunks_to_process = [chunk1] + ([chunk2] if chunk2.strip() else [])
        
        all_raw_entities = []
        for chunk in chunks_to_process:
            chunk_ents = ner_pipeline(chunk)
            all_raw_entities.extend(chunk_ents)

        skills = []
        entities_out = []

        # Known tech keywords để whitelist (bổ sung cho NER khi model classify sai)
        TECH_KEYWORDS = {
            "react native", "react", "vue", "angular", "flutter", "dart", "swift",
            "kotlin", "android", "ios", "javascript", "typescript", "python", "java",
            "nodejs", "node.js", "nestjs", "express", "fastapi", "django", "spring",
            "docker", "kubernetes", "git", "redux", "graphql", "rest api", "firebase",
            "mongodb", "postgresql", "mysql", "redis", "aws", "azure", "linux",
            "html", "css", "tailwind", "webpack", "expo", "xcode", "socket.io",
            "pytorch", "tensorflow", "scikit-learn", "pandas", "numpy",
        }

        for ent in all_raw_entities:
            word = ent["word"].strip().lower()
            # Làm sạch artifact từ tokenizer BERT (##subword)
            word = word.replace(" ##", "").replace("##", "")
            group = ent.get("entity_group", ent.get("entity", ""))
            score = float(ent["score"])

            if score < 0.6:  # Lọc bỏ confidence thấp
                continue

            entities_out.append({
                "word": word,
                "entity_group": group,
                "score": round(score, 4),
            })

            group_upper = group.upper()
            is_skill_entity = any(tag in group_upper for tag in ["SKILL", "DESIG", "TECH", "TOOL", "COMP"])
            
            # Strategy 1: entity được model classify là skills category
            if is_skill_entity:
                # Post-process: nếu entity dài và chứa delimiter → split thành sub-skills
                if len(word) > 20 and any(d in word for d in [",", "|", "/", "•", "·", " and "]):
                    delimiters = [",", "|", "/", "•", "·", " and "]
                    sub_text = word
                    for d in delimiters:
                        sub_text = sub_text.replace(d, "|||")
                    sub_skills = [s.strip() for s in sub_text.split("|||") if 2 <= len(s.strip()) <= 30]
                    for sub in sub_skills:
                        if sub and sub not in skills:
                            skills.append(sub)
                elif len(word) >= 2 and word not in skills:
                    skills.append(word)
            
            # Strategy 2: bất kỳ entity nào match tech keywords → thêm vào skills
            for kw in TECH_KEYWORDS:
                if kw in word and kw not in skills:
                    skills.append(kw)
                    break

        # Dedup và clean
        skills = [s for s in dict.fromkeys(skills) if s and not s.startswith("##")]
        
        logger.info(f"NER extracted {len(skills)} skills, {len(entities_out)} total entities")
        return skills, entities_out

    except Exception as e:
        logger.error(f"Lỗi NER extraction: {e}")
        return [], []


def compute_skill_match(
    extracted_skills: list[str],
    target_role: Optional[str],
    cv_text: str,
) -> tuple[int, list[str]]:
    """
    Tính điểm skill match dựa trên skills được NER extract
    so với skills cần thiết cho target_role.
    """
    role = (target_role or "fullstack").lower()
    required = ROLE_REQUIRED_SKILLS.get(role, ROLE_REQUIRED_SKILLS["fullstack"])

    # Kết hợp NER skills + từ khóa thủ công từ CV text
    cv_lower = cv_text.lower()
    all_found = set(extracted_skills)

    for req_skill in required:
        if req_skill in cv_lower:
            all_found.add(req_skill)

    matched = [s for s in required if any(s in f or f in s for f in all_found)]
    missing = [s for s in required if s not in matched]

    if len(required) == 0:
        return 50, []

    score = int((len(matched) / len(required)) * 100)
    return min(score, 100), missing[:5]  # max 5 missing skills


# ─── Endpoints ───────────────────────────────────────────────────────────────
@app.get("/health")
async def health():
    return {
        "status": "ok",
        "embedding_model": "loaded" if embedding_model is not None else "not loaded",
        "ner_model": "loaded" if ner_pipeline is not None else "not loaded",
        "version": "1.0.0",
    }


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    """
    Phân tích CV text với 2 model HuggingFace:
    1. Semantic Similarity (all-MiniLM-L6-v2) — đo độ khớp CV vs JD
    2. Skill NER (resume-ner-bert-v2) — trích xuất kỹ năng thực sự từ CV text
    """
    if not req.cv_text or len(req.cv_text.strip()) < 50:
        raise HTTPException(status_code=400, detail="cv_text quá ngắn (tối thiểu 50 ký tự)")

    logger.info(f"📄 Phân tích CV ({len(req.cv_text)} chars), JD: {'có' if req.jd_text else 'không'}, Role: {req.target_role}")

    # 1. Semantic similarity
    sem_score, sem_model = compute_semantic_score(req.cv_text, req.jd_text)
    sem_score_100 = int(sem_score * 100)

    # 2. Skill NER extraction
    extracted_skills, raw_entities = extract_skills_ner(req.cv_text)

    # 3. Skill match vs target role
    skill_match, missing_skills = compute_skill_match(
        extracted_skills,
        req.target_role,
        req.cv_text,
    )

    logger.info(
        f"✅ Kết quả: semantic={sem_score_100}/100, "
        f"skills={len(extracted_skills)}, skill_match={skill_match}/100"
    )

    return AnalyzeResponse(
        semantic_score=round(sem_score, 4),
        semantic_score_100=sem_score_100,
        semantic_model=sem_model,
        extracted_skills=extracted_skills,
        extracted_entities=[
            SkillEntity(**e) for e in raw_entities[:30]  # max 30 entities
        ],
        ner_model="yashpwr/resume-ner-bert-v2" if ner_pipeline else "unavailable",
        skill_match_score=skill_match,
        top_missing_skills=missing_skills,
        embedding_available=embedding_model is not None,
        ner_available=ner_pipeline is not None,
    )


# ─── Entry Point ─────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001, log_level="info")
