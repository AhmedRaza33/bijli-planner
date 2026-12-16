"""Session state: the household being edited, the chosen month, cached plans and the store."""

from __future__ import annotations

import calendar
from datetime import date

import streamlit as st

from bijli.models.appliances import from_type
from bijli.models.household import Household
from bijli.planner import DayPlan, plan_day
from bijli.samples import sample_homes
from bijli.storage import Store
from bijli.tariffs.repository import tariff_for, tariff_versions

DEFAULT_SAMPLE = "TOU home with 5 kW of solar (Lahore)"
PAGES: dict[str, st.Page] = {}  # filled by streamlit_app.py so views can link to each other

SCENARIO_LABELS = {"typical": "Typical", "bad": "Hazy", "clear": "Clear"}
CLASS_LABELS = {
    "auto": "Work it out from my bills",
    "lifeline": "Lifeline",
    "protected": "Protected",
    "unprotected": "Unprotected",
    "prepaid": "Prepaid",
    "tou": "Time of use (TOU)",
}
EXPORT_LABELS = {
    "none": "No export (zero-export inverter or no agreement)",
    "net_billing": "Net billing (connected from 9 Feb 2026)",
    "net_metering": "Net metering (agreement signed before 9 Feb 2026)",
}


def init() -> None:
    ss = st.session_state
    if "home" not in ss:
        ss.home = sample_homes()[DEFAULT_SAMPLE]
        ss.home_source = "sample"
        ss.home_version = 0
        ss.editor_version = 0
    ss.setdefault("period", default_period())
    ss.setdefault("scenario", "typical")


def home() -> Household:
    return st.session_state.home


def set_home(new_home: Household, source: str) -> None:
    ss = st.session_state
    ss.home = new_home
    ss.home_source = source
    ss.home_version += 1  # gives every input widget a fresh key, so it shows the new home
    ss.editor_version += 1


def key(name: str) -> str:
    return f"{name}_{st.session_state.home_version}"


def editor_key(name: str) -> str:
    return f"{name}_{st.session_state.home_version}_{st.session_state.editor_version}"


def bump_editors() -> None:
    st.session_state.editor_version += 1


def available_periods() -> list[tuple[int, int]]:
    """Billing months that a verified tariff covers, up to 12 months ahead."""
    start = min(v.effective_from for v in tariff_versions() if v.status == "verified")
    today = date.today()
    periods, (y, m) = [], (start.year, start.month)
    while (y, m) <= (today.year + 1, today.month):
        try:
            tariff_for(y, m)
            periods.append((y, m))
        except LookupError:
            pass
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return periods


def default_period() -> tuple[int, int]:
    today = (date.today().year, date.today().month)
    periods = available_periods()
    return today if today in periods else periods[-1]


def period_label(period: tuple[int, int]) -> str:
    return f"{calendar.month_name[period[1]]} {period[0]}"


def month_picker(label: str = "Month") -> tuple[int, int]:
    periods = available_periods()
    current = st.session_state.period if st.session_state.period in periods else periods[-1]
    choice = st.selectbox(label, periods, index=periods.index(current), format_func=period_label, key="period_picker")
    st.session_state.period = choice
    return choice


@st.cache_data(show_spinner=False, max_entries=64)
def _cached_plan(home_json: str, year: int, month: int, scenario: str) -> DayPlan:
    return plan_day(Household.from_json(home_json), year, month, scenario)


def current_plan(scenario: str | None = None) -> DayPlan:
    year, month = st.session_state.period
    return _cached_plan(home().to_json(), year, month, scenario or st.session_state.scenario)


@st.cache_resource
def store() -> Store:
    return Store()


def starter_home() -> Household:
    """A home with the most common appliances, ready to edit."""
    return Household(
        name="My home",
        appliances=[
            from_type("fan_conventional", 3),
            from_type("led_bulb", 6),
            from_type("fridge"),
            from_type("led_tv"),
            from_type("wifi_router"),
            from_type("water_motor"),
            from_type("washing_machine"),
            from_type("iron"),
        ],
    )


def rs(amount: float) -> str:
    """Rupees the way a bill shows them; tiny negatives print as zero."""
    if abs(amount) < 0.5:
        amount = 0.0
    sign = "-" if amount < 0 else ""
    return f"{sign}Rs {abs(amount):,.0f}"
