"""Solar, load, calibration and price models."""

import calendar

import pytest

from bijli.calibration import calibrate_season, estimated_import_units, k_for_month
from bijli.models.appliances import from_type, power_ranges
from bijli.models.household import BillRecord, Household, check_household
from bijli.models.load import build_load, occupancy
from bijli.models.prices import build_prices, peak_fraction
from bijli.models.solar import cities, daily_stats, profile_kw_per_kwp, solar_kw
from bijli.samples import sample_homes
from bijli.tariffs.bill import MonthlyUsage
from bijli.tariffs.repository import tariff_for


@pytest.mark.parametrize("city", cities())
def test_hourly_profile_adds_up_to_the_daily_mean(city):
    for month in range(1, 13):
        profile = profile_kw_per_kwp(city, month)
        assert profile.sum() == pytest.approx(daily_stats(city, month)["mean"], abs=0.05)
        assert profile.max() < 1.0  # never the nameplate power


def test_five_kw_in_lahore_peaks_near_3_4_kw():
    april = solar_kw("Lahore", 4, 5.0)
    assert 3.2 < april.max() < 3.6
    assert 24 < april.sum() < 26  # about 25 kWh on a typical April day


@pytest.mark.parametrize("city", cities())
def test_almost_no_solar_in_the_evening_peak(city):
    # At most 2.3% of a day's output falls in peak hours (Quetta, first peak hour in February);
    # Lahore stays under 0.5%. Only a battery or load shifting can cut peak imports.
    group = "KE" if city == "Karachi" else "XWDISCO"
    limit = 0.005 if city == "Lahore" else 0.025
    for month in range(1, 13):
        profile = profile_kw_per_kwp(city, month)
        assert (profile * peak_fraction(group, month)).sum() / profile.sum() < limit


def test_weather_scenarios_are_ordered():
    for month in (1, 6):
        bad, typical, clear = (solar_kw("Islamabad", month, 5.0, s).sum() for s in ("bad", "typical", "clear"))
        assert bad < typical < clear


def test_extra_losses_scale_output():
    assert solar_kw("Multan", 3, 4.0, extra_loss_pct=10).sum() == pytest.approx(0.9 * solar_kw("Multan", 3, 4.0).sum())


def test_occupancy_wraps_past_midnight():
    assert occupancy(22, 4).tolist() == [1, 1] + [0] * 20 + [1, 1]
    assert occupancy(7, 0.25)[7] == pytest.approx(0.25)
    assert occupancy(0, 30).sum() == 24


def test_load_model_keeps_every_kwh():
    home = sample_homes()["TOU home with 5 kW of solar (Lahore)"]
    for month in (1, 7):
        load = build_load(home, month)
        expected = sum(a.daily_kwh(month) for a in home.appliances)
        assert load.daily_kwh == pytest.approx(expected)


def test_calibration_keeps_one_go_runs_the_same_length():
    home = sample_homes()["Unprotected 300-unit home (Islamabad)"]
    washing = {f.key: f for f in build_load(home, 12, k=1.3).flexible}["washing_machine"]
    assert washing.hours == 1.0  # a wash cycle doesn't get longer...
    assert washing.run_share == pytest.approx(3 / 7 * 1.3)  # ...it happens more often
    assert washing.energy_kwh == pytest.approx(0.5 * 3 / 7 * 1.3)


def test_the_factor_that_would_match_the_bills_is_found_but_not_applied():
    home = sample_homes()["TOU home with 5 kW of solar (Lahore)"]
    result = calibrate_season(home, "summer")
    assert not result.applied  # the plan uses the list as entered
    estimate = sum(estimated_import_units(home, y, m, result.k) for y, m in result.bill_months)
    assert estimate == pytest.approx(result.billed_units, rel=1e-6)
    assert k_for_month({"summer": result}, 7)[0] == 1.0


def test_the_bills_say_whether_the_list_is_close():
    small = Household(appliances=[from_type("fridge"), from_type("led_bulb", 4)], bills=[BillRecord(2026, 7, 900)])
    low = calibrate_season(small, "summer")
    assert low.match == "low" and "missing" in low.message
    big = Household(appliances=[from_type("fridge"), from_type("led_bulb", 4)], bills=[BillRecord(2026, 7, 5)])
    high = calibrate_season(big, "summer")
    assert high.match == "high" and "Check the hours" in high.message
    home = sample_homes()["TOU home with 5 kW of solar (Lahore)"]
    est = calibrate_season(home, "summer")
    exact = Household(**{**home.__dict__, "bills": [BillRecord(y, m, est.estimated_units / len(est.bill_months)) for y, m in est.bill_months]})
    assert calibrate_season(exact, "summer").match == "close"


def _habits(imported, exported, peak):
    return MonthlyUsage(2026, 12, imported, export_kwh=exported, peak_import_kwh=peak)


def test_tou_prices_follow_the_peak_window():
    home = Household(utility="LESCO", sanctioned_load_kw=7)
    prices = build_prices(home, tariff_for(2026, 12), 12, "tou", _habits(500, 0, 150))
    assert prices.import_price[17:21].tolist() == [46.85] * 4
    assert prices.import_price[:17].max() == 34.53 and prices.import_price[21:].max() == 34.53


def test_karachi_half_hour_peak_window():
    frac = peak_fraction("KE", 7)
    assert frac[18] == 0.5 and frac[22] == 0.5 and frac[19:22].tolist() == [1, 1, 1]


def test_net_metering_prices_go_flat_once_exports_cancel_off_peak_units():
    home = Household(utility="K-Electric", city="Karachi", sanctioned_load_kw=8, pv_kwp=6, export_mode="net_metering")
    tariff = tariff_for(2026, 12)
    normal = build_prices(home, tariff, 12, "tou", _habits(600, 200, 150))
    assert normal.import_price.max() == 46.85 and normal.export_credit == 34.53
    cancelled = build_prices(home, tariff, 12, "tou", _habits(600, 500, 150))
    assert set(cancelled.import_price) == {46.85} and cancelled.export_credit == 46.85
    surplus = build_prices(home, tariff, 12, "tou", _habits(600, 800, 150))
    assert set(surplus.import_price) == {25.32} and surplus.export_credit == 25.32


def test_net_billing_export_credit():
    home = Household(sanctioned_load_kw=7, pv_kwp=5, export_mode="net_billing")
    prices = build_prices(home, tariff_for(2026, 12), 12, "tou", _habits(500, 300, 150))
    assert prices.export_credit == 8.13 and prices.export_allowed


def test_household_survives_a_json_round_trip():
    for home in sample_homes().values():
        assert Household.from_json(home.to_json()) == home


def test_input_checks():
    home = Household(
        appliances=[
            from_type("water_motor", power_w=5000),
            from_type("washing_machine", window_start=19, window_end=19),
        ]
    )
    problems = check_household(home, power_ranges())
    assert any("outside the usual" in p for p in problems)
    assert any("window must run forward" in p for p in problems)
    for sample in sample_homes().values():
        assert check_household(sample, power_ranges()) == []


def test_days_in_month_feed_the_estimate():
    home = Household(appliances=[from_type("fridge")])
    feb, mar = (estimated_import_units(home, 2026, m, 1.0) for m in (2, 3))
    assert feb / calendar.monthrange(2026, 2)[1] == pytest.approx(mar / 31)
