"""Token windows with section-aware boundaries and bounded model work."""

import re
from dataclasses import dataclass

HEADING = re.compile(
    r"(?im)^[ \t]*(?:work experience|experience|technical skills|skills|education|"
    r"projects?|certifications?|summary|requirements?|responsibilities|"
    r"kinh nghiệm(?: làm việc)?|kỹ năng|học vấn|dự án|chứng chỉ|"
    r"mục tiêu|yêu cầu|mô tả công việc)\b"
)


def sample_sections(text: str, limit: int) -> str:
    """Share the budget across sections, retaining both ends of long sections."""
    if len(text) <= limit:
        return text
    starts = sorted({0, *(m.start() for m in HEADING.finditer(text))})
    if len(starts) > limit // 64:
        # Repeated headings should not exhaust the budget on separators.
        starts = [0]
    sections = [text[a:b] for a, b in zip(starts, starts[1:] + [len(text)])]
    remaining = limit - len(sections) + 1
    order = sorted(range(len(sections)), key=lambda i: len(sections[i]))
    for count, idx in enumerate(order):
        quota = remaining // (len(order) - count)
        section = sections[idx]
        if len(section) > quota:
            half = quota // 2
            sections[idx] = section[:half] + "\n" + section[-(quota - half - 1):]
        remaining -= len(sections[idx])
    return "\n".join(sections)


@dataclass(frozen=True)
class Chunk:
    text: str
    tokens: int  # non-overlapping weight


def chunks(text, tokenizer, maximum: int, overlap: int = 32) -> list[Chunk]:
    limit = min(maximum, tokenizer.model_max_length) - tokenizer.num_special_tokens_to_add(pair=False)
    if limit <= overlap:
        raise ValueError("invalid model token limit")
    encoding = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True,
                         truncation=False, verbose=False)
    offsets = encoding["offset_mapping"]
    if not offsets:
        raise ValueError("empty token sequence")
    boundaries = {m.start() for m in HEADING.finditer(text)}
    output = []
    start = previous_end = 0
    while start < len(offsets):
        end = min(start + limit, len(offsets))
        if end < len(offsets):
            # Prefer a natural break in the final third of a full window.
            minimum = start + max(overlap + 1, limit * 2 // 3)
            for i in range(end, minimum - 1, -1):
                if offsets[i][0] in boundaries:
                    end = i
                    break
        piece = text[offsets[start][0]:offsets[end-1][1]]
        output.append(Chunk(piece, end - previous_end))
        if end == len(offsets):
            break
        previous_end = end
        start = end - overlap
    return output
