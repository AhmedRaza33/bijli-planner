"""The tariff admin workflow: draft, validate, verify by someone else, publish."""

import pytest

from bijli.tariffs import repository
from bijli.tariffs.admin import TariffWorkflow, WorkflowError, check, cross_check, diff, rates


@pytest.fixture
def workflow(tmp_path, monkeypatch):
    monkeypatch.setenv("BIJLI_LOCAL_DATA", str(tmp_path))
    repository.refresh()
    yield TariffWorkflow()
    monkeypatch.delenv("BIJLI_LOCAL_DATA")
    repository.refresh()


def new_version(workflow, by="ayesha"):
    base = repository.raw_tariff("CY2026-SRO279")
    slabs = base["slab_classes"]["unprotected"]["slabs"]
    slabs[0]["rate"] = 23.00
    changes = {
        "id": "CY2027-TEST1",
        "name": "Test revision",
        "source_ref": "SRO 1(I)/2027 (test)",
        "effective_from": "2027-01-01",
        "notified_on": "2026-12-20",
        "slab_classes": base["slab_classes"],
    }
    return workflow.create(changes, by=by, base_id="CY2026-SRO279")


def test_full_workflow_publishes_a_version_the_planner_uses(workflow):
    draft = new_version(workflow)
    assert draft.status == "draft" and draft.created_by == "ayesha"
    assert workflow.validate(draft.id, "ayesha").status == "validated"
    with pytest.raises(WorkflowError, match="different person"):
        workflow.verify(draft.id, "ayesha", checked_against_source=True)
    with pytest.raises(WorkflowError, match="Confirm"):
        workflow.verify(draft.id, "bilal", checked_against_source=False)
    assert workflow.verify(draft.id, "bilal", checked_against_source=True).verified_by == "bilal"
    published = workflow.publish(draft.id, "bilal")
    assert published.status == "published"
    assert [e.action for e in published.history] == ["created", "validated", "verified", "published"]
    assert repository.tariff_for(2027, 1).id == "CY2027-TEST1"
    assert repository.tariff_for(2026, 12).id == "CY2026-SRO279"
    assert repository.tariff_for(2027, 1).slab_classes["unprotected"].slabs[0].rate == 23.00


def test_steps_out_of_order_are_refused(workflow):
    draft = new_version(workflow)
    with pytest.raises(WorkflowError):
        workflow.verify(draft.id, "bilal", checked_against_source=True)  # not validated yet
    with pytest.raises(WorkflowError):
        workflow.publish(draft.id, "bilal")  # not verified yet
    with pytest.raises(WorkflowError, match="who is making"):
        workflow.validate(draft.id, " ")


def test_an_edit_sends_it_back_and_the_editor_cannot_verify(workflow):
    draft = new_version(workflow)
    workflow.validate(draft.id, "ayesha")
    tariff = dict(workflow.get(draft.id).tariff)
    tariff["name"] = "Test revision, corrected"
    edited = workflow.edit(draft.id, tariff, "bilal")
    assert edited.status == "draft"
    workflow.validate(draft.id, "bilal")
    with pytest.raises(WorkflowError, match="different person"):
        workflow.verify(draft.id, "bilal", checked_against_source=True)
    assert workflow.verify(draft.id, "chand", checked_against_source=True).status == "verified"


def test_validation_catches_bad_slabs(workflow):
    draft = new_version(workflow)
    tariff = dict(draft.tariff)
    tariff["slab_classes"] = {**tariff["slab_classes"]}
    tariff["slab_classes"]["protected"] = {
        "previous_slab_benefit": True,
        "slabs": [{"max_units": 200, "rate": 10.0, "fixed_per_kw": 0}, {"max_units": 100, "rate": -1, "fixed_per_kw": 0}],
    }
    workflow.edit(draft.id, tariff, "ayesha")
    result = workflow.validate(draft.id, "ayesha")
    assert result.status == "draft"
    assert any("must increase" in p for p in result.problems) and any("positive" in p for p in result.problems)


def test_duplicate_ids_are_refused(workflow):
    with pytest.raises(WorkflowError, match="already exists"):
        workflow.create({"id": "CY2026-SRO279"}, by="ayesha", base_id="CY2026-SRO279")


def test_check_wants_a_source():
    raw = repository.raw_tariff("CY2026-SRO279")
    assert check(raw) == []
    assert any("Link the source" in p for p in check({**raw, "source_url": "ftp://x"}))
    assert any("Missing field" in p for p in check({"id": "X1Y"}))


def test_diff_lists_changed_values():
    a = {"tou": {"peak_rate": 46.85, "offpeak_rate": 34.53}, "slabs": [1, 2]}
    b = {"tou": {"peak_rate": 48.00, "offpeak_rate": 34.53}, "slabs": [1, 3]}
    assert diff(a, b) == [("slabs[1]", 2, 3), ("tou.peak_rate", 46.85, 48.00)]


def test_cross_check_finds_rates_in_the_sro_text():
    raw = repository.raw_tariff("CY2026-SRO279")
    text = "a) Up to 50 Units  3.95\n001-100 Units  275  22.44\nPeak 46.85  Off-Peak 34.53\n"
    found = {row["field"]: row for row in cross_check(raw, text)}
    assert found["unprotected slab 1 (up to 100 units) rate"]["lines"] == [2]
    assert found["lifeline slab 1 (up to 50 units) rate"]["found"]
    assert found["TOU peak rate"]["lines"] == [3]
    assert not found["prepaid rate"]["found"]
    assert len(rates(raw)) == len(found)
