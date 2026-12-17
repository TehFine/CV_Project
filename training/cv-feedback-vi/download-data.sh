#!/usr/bin/env bash
set -euo pipefail

directory="$(cd -- "$(dirname -- "$0")" && pwd)/data"
huggingface='https://huggingface.co'
failed=0

download() {
    local url="$1"
    local destination="$directory/$2"
    mkdir -p "$(dirname -- "$destination")"
    if [[ -s "$destination" ]]; then
        return
    fi
    if curl --fail --location --silent --show-error --retry 2 --connect-timeout 20 \
        --output "$destination.part" "$url"; then
        mv -- "$destination.part" "$destination"
        printf '%s (%s bytes)\n' "$destination" "$(wc -c < "$destination")"
    else
        failed=1
    fi
}

download "$huggingface/datasets/yashpwr/resume-ner-training-data/resolve/91b2d18ce025564f8f729ab807c224f89208942a/default/train/0000.parquet?download=true" \
    'resume-ner/yashpwr.parquet'
download "$huggingface/datasets/Mehyaar/Annotated_NER_PDF_Resumes/resolve/1f1be3de47defbd77c1ca65e40e3bb9c7d01e63f/ResumesJsonAnnotated.zip?download=true" \
    'resume-ner/mehyaar-annotations.zip'
download 'https://raw.githubusercontent.com/DataTurks-Engg/Entity-Recognition-In-Resumes-SpaCy/master/traindata.json' \
    'resume-ner/dataturks.jsonl'
download 'https://codeload.github.com/vrundag91/Resume-Corpus-Dataset/zip/refs/heads/main' \
    'resume-ner/resume-corpus.zip'
download "$huggingface/sentence-transformers/all-MiniLM-L6-v2/resolve/main/data_config.json" \
    'minilm/data_config.json'
download "$huggingface/datasets/sentence-transformers/all-nli/resolve/98908bf/pair-class/train-00000-of-00001.parquet?download=true" \
    'minilm/all-nli-train.parquet'
download "$huggingface/datasets/cnamuangtoun/resume-job-description-fit/resolve/08978e2/train.csv?download=true" \
    'cv-jd/train.csv'
download "$huggingface/datasets/cnamuangtoun/resume-job-description-fit/resolve/08978e2/test.csv?download=true" \
    'cv-jd/test.csv'
exit "$failed"
