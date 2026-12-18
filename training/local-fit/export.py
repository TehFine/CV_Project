"""Refit the selected configuration on train, export only prediction parameters."""

import json

from dataset import REPORTS, ROOT, SHA256, load
from features import extract
from train import estimator, inputs

ARTIFACT = ROOT / "backend/src/ai-engine/algorithms/fit-v3.json"


def compact_tree(tree):
    assert not any(tree["split_type"])  # only numeric splits
    result = []
    for i, left in enumerate(tree["left_children"]):
        value = tree["split_conditions"][i]
        if left < 0:
            result.append(value)
        else:
            result.append(
                [
                    tree["split_indices"][i],
                    value,
                    left,
                    tree["right_children"][i],
                    tree["default_left"][i],
                ]
            )
    return result


def export(selection, path=ARTIFACT):
    assert selection["data_sha256"] == SHA256
    # A different winner requires its own tested Node inference implementation.
    if selection["selected"] != "xgboost":
        raise ValueError("Expected the selected XGBoost configuration for v3")
    chosen = selection["models"]["xgboost"]
    docs, pairs, y, _, train, val = load()
    assert not len(val)
    info, _, blocks = extract(docs, pairs, train)
    cfg = chosen["config"]
    x = inputs(info, blocks, "xgboost", cfg)
    model = estimator("xgboost", cfg).fit(x, y)
    learner = json.loads(model.get_booster().save_raw(raw_format="json"))["learner"]
    forest = learner["gradient_booster"]["model"]
    assert forest["tree_info"] == [0, 1, 2] * cfg[1]
    data = {key: info[key] for key in ("corpus", "columns", "mean", "scale")}
    data.update(
        method="XGBoost",
        trainPairs=len(train),
        dataSha256=SHA256,
        thresholds=chosen["thresholds"],
        matchWeights=chosen["match_weights"],
        depth=cfg[0],
        rounds=cfg[1],
        base=json.loads(learner["learner_model_param"]["base_score"]),
        trees=[compact_tree(tree) for tree in forest["trees"]],
    )
    path.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        + "\n"
    )
    print(f"Exported {cfg[1]} rounds ({len(data['trees'])} trees) to {path}")


if __name__ == "__main__":
    export(json.loads((REPORTS / "selection.json").read_text()))
