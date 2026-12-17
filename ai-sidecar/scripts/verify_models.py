"""Exercise both models offline, including tokenizers and inference."""

import argparse
import os
import sys
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = os.environ["TRANSFORMERS_OFFLINE"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from main import AnalyzeRequest, AnalyzeResponse, analyze_document, load_models


def verify(request: AnalyzeRequest) -> AnalyzeResponse:
    result = analyze_document(request)
    print(f"MiniLM={result.semantic_status} BERT={result.ner_status}")
    if result.semantic_status != "success" or result.ner_status != "success":
        raise SystemExit("Both models must complete inference.")
    if result.semantic_score_100 is None or not 0 <= result.semantic_score_100 <= 100:
        raise SystemExit("Missing or invalid semantic score.")
    return result


def verify_long_documents():
    experience = "Maintained the booking service and monitored response times.\n"
    for repetitions, truncated in [(60, False), (360, True)]:
        result = verify(AnalyzeRequest(
            cv_text="Experience\n" + experience * repetitions + "Kỹ năng\nNode.js, Docker",
            jd_text=None if truncated else "Maintain the booking platform. " * 70,
            required_skills=["nodejs", "docker", "redis"],
            skill_aliases={"nodejs": ["node.js"]},
        ))
        stats = result.processing
        print(stats)
        if stats.truncated != truncated or min(stats.cv_chunks, stats.ner_chunks) < 2:
            raise SystemExit("Unexpected CV window count or truncation state.")
        if (truncated and stats.jd_chunks != 0) or (not truncated and stats.jd_chunks < 2):
            raise SystemExit("Unexpected job description window count.")
        if result.top_missing_skills != ["redis"] or round(result.skill_match_score or 0) != 67:
            raise SystemExit("Skills at the end of the document were not matched correctly.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--long", action="store_true", help="Also verify long CV and JD windows.")
    args = parser.parse_args()
    load_models()
    short = verify(AnalyzeRequest(
        cv_text="Backend Developer\nExperience\nBuilt order APIs in Python.\nSkills\nDocker",
        jd_text="Develop API services in Python and Docker.",
        required_skills=["python", "docker"],
    ))
    if short.skill_match_score != 100:
        raise SystemExit("Unexpected skill score for the short CV.")
    if args.long:
        verify_long_documents()
