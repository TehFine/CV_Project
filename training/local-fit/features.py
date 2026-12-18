"""Generate features in TypeScript exactly as for a new request to the API."""

import json
import subprocess

import numpy as np
from dataset import ROOT
from scipy import sparse
from sklearn.preprocessing import StandardScaler, normalize


def matrix(rows, size):
    lengths = [len(row) for row in rows]
    elements = np.array([pair for row in rows for pair in row])
    return sparse.csr_matrix(
        (elements[:, 1], elements[:, 0].astype(int), np.cumsum([0] + lengths)),
        shape=(len(rows), size),
    )


def extract(documents, pairs, train):
    command = [
        "backend/node_modules/.bin/ts-node",
        "--transpile-only",
        "-P",
        "backend/tsconfig.json",
        "training/local-fit/features.ts",
    ]
    payload = {"documents": documents, "pairs": pairs.tolist(), "train": train.tolist()}
    data = json.loads(
        subprocess.check_output(command, cwd=ROOT, input=json.dumps(payload).encode())
    )
    width = len(data["corpus"]["terms"])
    docs = matrix(data.pop("documents"), width)
    overlap = matrix(data.pop("overlap"), width)
    dense = np.array(data.pop("dense"))
    scaler = StandardScaler().fit(dense[train])
    cv, jd = pairs.T

    # Outer products of the most common TF-IDF coordinates model combinations of
    # CV and JD terms. Select the columns on distinct documents in this fold only.
    def prominent(indices):
        weights = docs[np.unique(indices[train])].sum(axis=0).A1
        columns = np.argsort(-weights, kind="stable")[:100]
        reduced = docs[indices][:, columns].toarray()
        cutoff = np.partition(reduced, -25, axis=1)[:, -25]
        reduced[reduced < cutoff[:, None]] = 0
        return columns.tolist(), normalize(reduced)

    c_cols, c = prominent(cv)
    j_cols, j = prominent(jd)
    # Sparse row-wise products keep the training matrix small.
    b = sparse.csr_matrix(j)
    cross = sparse.hstack(
        [b.multiply(c[:, i : i + 1]) for i in range(c.shape[1])], format="csr"
    )
    cross.eliminate_zeros()
    data.update(
        cvTerms=c_cols,
        jdTerms=j_cols,
        mean=scaler.mean_.tolist(),
        scale=scaler.scale_.tolist(),
    )
    return data, dense, [scaler.transform(dense), docs[cv], docs[jd], overlap, cross]
