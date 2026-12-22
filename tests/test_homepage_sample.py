"""The homepage's worked example must be what the planner computes today.

If this fails after a change to the engine or the tariff data, regenerate the file:
    python -m api.homepage_sample
"""

import json

import pytest

from api.homepage_sample import OUT, build


def test_homepage_sample_is_current():
    assert OUT.exists(), "Run python -m api.homepage_sample"
    saved = json.loads(OUT.read_text(encoding="utf-8"))
    fresh = json.loads(json.dumps(build()))
    # Plans can differ by solver rounding; money must agree to the rupee, the rest exactly.
    for key in ("usual", "plan", "saving"):
        assert saved["bills"][key] == pytest.approx(fresh["bills"][key], abs=1.0), key
    assert saved["cliff"]["difference"] == pytest.approx(fresh["cliff"]["difference"], abs=0.01)
    for side in ("below", "above"):
        assert saved["cliff"][side]["payable"] == pytest.approx(fresh["cliff"][side]["payable"], abs=0.01)
        assert saved["cliff"][side]["class"] == fresh["cliff"][side]["class"]
    assert saved["tariff"] == fresh["tariff"]
    assert saved["prices"] == fresh["prices"]
    assert [m["name"] for m in saved["moved"]] == [m["name"] for m in fresh["moved"]]
    assert len(saved["slots"]) == len(fresh["slots"]) == 24


def test_homepage_sample_tells_the_truth_about_the_cliff():
    sample = build()
    below, above = sample["cliff"]["below"], sample["cliff"]["above"]
    assert below["class"] == "protected" and above["class"] == "unprotected"
    assert above["payable"] > below["payable"]
    assert sample["bills"]["plan"] < sample["bills"]["usual"]
