"""Golden bills: the calculator against hand calculations for the five test homes.

Each expected value is written out from the SRO rates, so a wrong rule in
the calculator can't hide behind its own arithmetic. The MVP gate is that
every test home matches its hand calculation.
"""

import pytest

from bijli.tariffs.bill import (
    BillSettings,
    MonthlyUsage,
    compute_bill,
    resolve_consumer_class,
    slab_cliff,
    whole_units,
)
from bijli.tariffs.repository import tariff_for

QTA = 1.1948  # quarterly adjustment on Dec 2026 - Feb 2027 bills, SRO 2356(I)/2026
GST = 0.18


def bill(usage: MonthlyUsage, **settings):
    return compute_bill(usage, BillSettings(**settings), tariff_for(usage.year, usage.month))


def test_home_1_small_protected_home():
    """150 units in Dec 2026 on 1 kW: the first 100 units at the previous slab's rate."""
    b = bill(MonthlyUsage(2026, 12, 150), utility_group="XWDISCO", consumer_class="protected", sanctioned_load_kw=1)
    energy = 100 * 10.54 + 50 * 13.01
    fixed = 300 * 1
    adjustments = 150 * QTA
    gst = GST * (energy + fixed + adjustments)
    assert b.energy_charges == pytest.approx(energy)
    assert b.fixed_charges == pytest.approx(fixed)
    assert b.adjustments == pytest.approx(adjustments)
    assert b.taxes == pytest.approx(gst)
    assert b.payable == pytest.approx(energy + fixed + adjustments + gst)
    assert b.payable == pytest.approx(2576.79, abs=0.01)
    assert b.is_estimate


def test_home_2_unprotected_300_units():
    """300 units in Dec 2026 on 2 kW: every unit at the 201-300 slab rate."""
    b = bill(MonthlyUsage(2026, 12, 300), utility_group="XWDISCO", consumer_class="unprotected", sanctioned_load_kw=2)
    energy, fixed, adjustments = 300 * 33.10, 350 * 2, 300 * QTA
    assert b.payable == pytest.approx((energy + fixed + adjustments) * (1 + GST))
    assert b.payable == pytest.approx(12966.36, abs=0.01)


def test_home_2_the_301st_unit_costs_more_than_a_thousand_rupees():
    settings = dict(utility_group="XWDISCO", consumer_class="unprotected", sanctioned_load_kw=2)
    at_300 = bill(MonthlyUsage(2026, 12, 300), **settings)
    at_301 = bill(MonthlyUsage(2026, 12, 301), **settings)
    assert at_301.energy_charges - at_300.energy_charges == pytest.approx(301 * 36.46 - 300 * 33.10)  # Rs 1,044
    assert at_301.payable - at_300.payable == pytest.approx(
        ((301 * 36.46 + 400 * 2 + 301 * QTA) - (300 * 33.10 + 350 * 2 + 300 * QTA)) * (1 + GST)
    )
    cliff = slab_cliff(MonthlyUsage(2026, 12, 301), BillSettings(**settings), tariff_for(2026, 12))
    assert cliff["limit"] == 300 and cliff["units_over"] == 1
    assert cliff["saving_rs"] == pytest.approx(at_301.payable - at_300.payable)


def test_home_3_tou_home_with_net_billing():
    """July 2026 (no quarterly adjustment): 150 peak and 450 off-peak units, 250 exported, MDI 3.8 kW."""
    b = bill(
        MonthlyUsage(2026, 7, 600, export_kwh=250, peak_import_kwh=150, max_demand_kw=3.8),
        utility_group="XWDISCO",
        consumer_class="tou",
        sanctioned_load_kw=6,
        phase=3,
        export_mode="net_billing",
    )
    energy = 150 * 46.85 + 450 * 34.53
    fixed = 675 * max(0.5 * 6, 3.8)
    assert b.peak_units == 150 and b.offpeak_units == 450
    assert b.adjustments == 0
    assert b.payable == pytest.approx((energy + fixed) * (1 + GST))
    assert b.payable == pytest.approx(29654.58, abs=0.01)
    assert b.export_credit == pytest.approx(250 * 8.13)  # NAEPP, kept apart from the payable amount
    assert b.net_cost == pytest.approx(29654.58 - 2032.50, abs=0.01)


def test_home_4_ke_non_filer_with_fuel_adjustment():
    """520 units on K-Electric, Dec 2026, FCA of -Rs 0.50, not on the taxpayer list."""
    b = bill(
        MonthlyUsage(2026, 12, 520),
        utility_group="KE",
        consumer_class="unprotected",
        sanctioned_load_kw=3,
        filer=False,
        fca_rs_per_kwh=-0.50,
    )
    energy = 520 * 40.22
    fixed = 675 * 3
    adjustments = 520 * QTA + 520 * -0.50
    duty = 0.015 * energy
    gst = GST * (energy + fixed + adjustments)
    before_income_tax = energy + fixed + adjustments + duty + gst
    assert before_income_tax >= 25000
    assert b.payable == pytest.approx(before_income_tax * 1.075)
    assert b.payable == pytest.approx(29894.18, abs=0.01)


def test_home_5_ke_tou_with_net_metering_in_january_2027():
    """Exports cancel off-peak units first; the CY2026 tariff is flagged as possibly out of date."""
    b = bill(
        MonthlyUsage(2027, 1, 700, export_kwh=300, peak_import_kwh=200, max_demand_kw=5.5),
        utility_group="KE",
        consumer_class="tou",
        sanctioned_load_kw=8,
        phase=3,
        export_mode="net_metering",
    )
    assert (b.peak_units, b.offpeak_units) == (200, 200)
    energy = 200 * 46.85 + 200 * 34.53
    fixed = 675 * max(4, 5.5)
    adjustments = 400 * QTA
    duty = 0.015 * energy
    gst = GST * (energy + fixed + adjustments)
    assert b.payable == pytest.approx(energy + fixed + adjustments + duty + gst)
    assert b.payable == pytest.approx(24394.52, abs=0.01)
    assert b.export_credit == 0
    assert any("out of date" in w for w in b.warnings)


def test_lifeline_bill_and_minimum_charge():
    b = bill(MonthlyUsage(2026, 12, 80), utility_group="XWDISCO", consumer_class="lifeline", sanctioned_load_kw=1)
    assert b.energy_charges == pytest.approx(80 * 7.74)
    assert b.fixed_charges == 0 and b.adjustments == 0  # no fixed charge and no quarterly adjustment
    tiny = bill(MonthlyUsage(2026, 12, 5), utility_group="XWDISCO", consumer_class="lifeline", sanctioned_load_kw=1)
    assert tiny.energy_charges == pytest.approx(75)  # 5 x 3.95 = 19.75, raised to the Rs 75 minimum
    assert tiny.payable == pytest.approx(75 * (1 + GST))


def test_protected_home_over_200_units_pays_unprotected_rates():
    b = bill(MonthlyUsage(2026, 7, 201), utility_group="XWDISCO", consumer_class="protected", sanctioned_load_kw=1)
    assert b.consumer_class == "unprotected"
    assert b.energy_charges == pytest.approx(201 * 33.10)  # Rs 6,653, as in the design doc
    assert any("protected status" in w for w in b.warnings)


def test_prepaid_has_no_quarterly_adjustment():
    b = bill(MonthlyUsage(2026, 12, 100), utility_group="XWDISCO", consumer_class="prepaid", sanctioned_load_kw=2)
    assert b.energy_charges == pytest.approx(100 * 42.12)
    assert b.fixed_charges == pytest.approx(675 * 2)
    assert b.adjustments == 0


def test_missing_fuel_adjustment_is_flagged():
    b = bill(MonthlyUsage(2026, 12, 250), utility_group="XWDISCO", consumer_class="unprotected", sanctioned_load_kw=2)
    assert any("Fuel charges adjustment not included" in w for w in b.warnings)


def test_units_round_half_up():
    assert whole_units(150.49) == 150
    assert whole_units(150.5) == 151


def test_consumer_class_rules():
    t = tariff_for(2026, 12)
    assert resolve_consumer_class(5, "auto", [], t)[0] == "tou"
    assert resolve_consumer_class(3, "auto", [150, 180, 200, 120, 90, 160], t)[0] == "protected"
    assert resolve_consumer_class(3, "auto", [150, 180, 201, 120, 90, 160], t)[0] == "unprotected"
    assert resolve_consumer_class(3, "auto", [150, 180], t)[0] == "unprotected"
    assert resolve_consumer_class(3, "prepaid", [], t)[0] == "prepaid"


def test_each_quarter_has_its_own_adjustment():
    """Apr-Jun 2026 is recovered on Sep-Nov bills at Rs 0.5194, Jul-Sep on Dec-Feb at Rs 1.1948."""
    tariff = tariff_for(2026, 11)
    settings = BillSettings("XWDISCO", "unprotected", 2.0)
    nov = compute_bill(MonthlyUsage(2026, 11, 133), settings, tariff)
    assert nov.adjustments == pytest.approx(133 * 0.5194)
    assert nov.payable == pytest.approx((133 * 28.91 + 300 * 2 + 133 * 0.5194) * (1 + GST))
    dec = compute_bill(MonthlyUsage(2026, 12, 133), settings, tariff_for(2026, 12))
    assert dec.adjustments == pytest.approx(133 * QTA)
    assert compute_bill(MonthlyUsage(2026, 8, 133), settings, tariff).adjustments == 0
