"""Tariff data: the shipped version matches the SRO and passes the import checks."""

from collections import Counter
from dataclasses import replace
from datetime import date

import pytest

from bijli.tariffs import repository
from bijli.tariffs.repository import Slab, SlabClass, peak_window, tariff_for, tariff_versions, validate_tariff


def test_shipped_versions_pass_validation():
    for version in tariff_versions():
        assert validate_tariff(version) == []


def test_version_in_force_for_december_2026():
    t = tariff_for(2026, 12)
    assert t.source_ref == "SRO 279(I)/2026"
    assert t.effective_from == date(2026, 2, 12)
    assert t.status == "verified"
    assert tariff_for(2026, 2).id == t.id  # notified on 12 Feb, so it covers February


def test_no_verified_version_before_the_sro():
    with pytest.raises(LookupError):
        tariff_for(2026, 1)


def test_rates_match_the_sro():
    t = tariff_for(2026, 12)
    unprotected = [(s.max_units, s.rate, s.fixed_per_kw) for s in t.slab_classes["unprotected"].slabs]
    assert unprotected == [
        (100, 22.44, 275),
        (200, 28.91, 300),
        (300, 33.10, 350),
        (400, 36.46, 400),
        (500, 38.95, 500),
        (600, 40.22, 675),
        (700, 41.85, 675),
        (None, 47.20, 675),
    ]
    protected = [(s.max_units, s.rate, s.fixed_per_kw) for s in t.slab_classes["protected"].slabs]
    assert protected == [(100, 10.54, 200), (200, 13.01, 300)]
    lifeline = [(s.max_units, s.rate, s.fixed_per_kw) for s in t.slab_classes["lifeline"].slabs]
    assert lifeline == [(50, 3.95, 0), (100, 7.74, 0)]
    assert (t.tou_peak_rate, t.tou_offpeak_rate, t.tou_fixed_per_kw) == (46.85, 34.53, 675)
    assert (t.prepaid_rate, t.prepaid_fixed_per_kw) == (42.12, 675)
    assert t.tou_min_sanctioned_kw == 5


def test_validation_catches_broken_slabs():
    t = tariff_for(2026, 12)
    broken = SlabClass(False, (Slab(200, 28.91, 300), Slab(100, 22.44, 275), Slab(None, -1.0, 0)))
    problems = validate_tariff(replace(t, slab_classes={"unprotected": broken}))
    assert any("increase" in p for p in problems)
    assert any("positive" in p for p in problems)
    assert validate_tariff(replace(t, tou_peak_rate=30.0)) == ["The TOU peak rate is below the off-peak rate."]


def test_draft_versions_never_reach_users(monkeypatch):
    t = tariff_for(2026, 12)
    draft = replace(t, id="CY2027-DRAFT", status="draft", effective_from=date(2027, 1, 1))
    monkeypatch.setattr(repository, "tariff_versions", lambda: (t, draft))
    assert repository.tariff_for(2027, 1).id == t.id
    assert repository.tariff_for(2027, 1, include_drafts=True).id == "CY2027-DRAFT"


@pytest.mark.parametrize("group", ["XWDISCO", "KE"])
def test_every_month_has_exactly_one_four_hour_peak_window(group):
    windows = repository._json("tou_windows.json")["windows"][group]
    assert Counter(m for w in windows for m in w["months"]) == {m: 1 for m in range(1, 13)}
    for month in range(1, 13):
        start, end = peak_window(group, month)
        assert end - start == 4


def test_peak_hours_by_season():
    assert peak_window("XWDISCO", 12) == (17, 21)
    assert peak_window("XWDISCO", 4) == (18, 22)
    assert peak_window("XWDISCO", 7) == (19, 23)
    assert peak_window("XWDISCO", 10) == (18, 22)
    assert peak_window("KE", 7) == (18.5, 22.5)
    assert peak_window("KE", 1) == (18, 22)


def test_every_rate_names_its_source():
    t = tariff_for(2026, 12)
    assert t.source_url.startswith("https://")
    for component in repository.bill_components():
        assert component["source_ref"] and component["source_url"].startswith("https://")
    for rate in repository.export_rates():
        assert rate["source_ref"] and rate["source_url"].startswith("https://")
