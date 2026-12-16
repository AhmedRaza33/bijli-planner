"""Screens 4 and 5: the appliance grid, and calibration against the bills."""

from __future__ import annotations

import pandas as pd
import streamlit as st

from app import state
from bijli.calibration import K_RANGE, calibrate
from bijli.models.appliances import appliance_library, from_type, power_ranges
from bijli.models.household import ROLES, RUN_MODES, Appliance, check_household

ROLE_LABELS = {"essential": "Essential", "flexible": "Flexible", "comfort": "Comfort"}
RUN_LABELS = {"fixed": "At its usual time", "pausable": "Can pause", "one_go": "Runs in one go"}
COLUMNS = [
    "name",
    "quantity",
    "power_w",
    "hours_summer",
    "hours_winter",
    "days_per_week",
    "role",
    "run",
    "usual_start",
    "window_start",
    "window_end",
]


def _num(value, default):
    """Editor cells come back as None, NaN or pd.NA when empty."""
    if value is None or pd.isna(value):
        return default
    return value


def appliances_frame(appliances: list[Appliance]) -> pd.DataFrame:
    rows = [{**{c: getattr(a, c) for c in COLUMNS}, "key": a.key, "type_id": a.type_id} for a in appliances]
    return pd.DataFrame(rows, columns=COLUMNS + ["key", "type_id"])


def frame_to_appliances(df: pd.DataFrame) -> list[Appliance]:
    out = []
    for row in df.to_dict("records"):
        role = row.get("role") if row.get("role") in ROLES else "essential"
        run = row.get("run") if row.get("run") in RUN_MODES else "fixed"
        out.append(
            Appliance(
                key=str(row["key"]),
                name=str(_num(row.get("name"), "Appliance")),
                quantity=int(_num(row.get("quantity"), 0)),
                power_w=float(_num(row.get("power_w"), 0.0)),
                hours_summer=float(_num(row.get("hours_summer"), 0.0)),
                hours_winter=float(_num(row.get("hours_winter"), 0.0)),
                days_per_week=float(_num(row.get("days_per_week"), 7)),
                role=role,
                run=run,
                usual_start=int(_num(row.get("usual_start"), 18)),
                window_start=int(_num(row.get("window_start"), 0)),
                window_end=int(_num(row.get("window_end"), 24)),
                type_id=_num(row.get("type_id"), None),
            )
        )
    return out


def _new_key(home, base: str) -> str:
    taken = {a.key for a in home.appliances}
    if base not in taken:
        return base
    n = 2
    while f"{base}_{n}" in taken:
        n += 1
    return f"{base}_{n}"


def render() -> None:
    st.set_page_config(layout="wide")  # the grid has 11 columns; other pages stay centred
    home = state.home()
    st.title("Appliances")
    st.caption(
        "Set how many you have and how you use them. Defaults come from labels and published sources; your own "
        "appliance's label always wins. Only **flexible** appliances move: essential and comfort loads stay put."
    )

    editor = state.editor_key("appliances")
    base = editor + "_base"
    if editor not in st.session_state:
        st.session_state[base] = appliances_frame(home.appliances)
    edited = st.data_editor(
        st.session_state[base],
        key=editor,
        hide_index=True,
        num_rows="fixed",
        height=35 * (len(st.session_state[base]) + 1) + 15,  # every row visible, with room for a sideways scrollbar
        column_order=COLUMNS,
        column_config={
            "name": st.column_config.TextColumn("Appliance", width="medium", required=True),
            "quantity": st.column_config.NumberColumn("How many", min_value=0, max_value=50, step=1, format="%d"),
            "power_w": st.column_config.NumberColumn("Watts each", min_value=1, max_value=10000, step=1, format="%.0f"),
            "hours_summer": st.column_config.NumberColumn("Hours a day, summer", min_value=0, max_value=24, step=0.25),
            "hours_winter": st.column_config.NumberColumn("Hours a day, winter", min_value=0, max_value=24, step=0.25),
            "days_per_week": st.column_config.NumberColumn("Days a week", min_value=0, max_value=7, step=1, format="%d"),
            "role": st.column_config.SelectboxColumn("Role", options=list(ROLES), format_func=ROLE_LABELS.get),
            "run": st.column_config.SelectboxColumn("How it runs", options=list(RUN_MODES), format_func=RUN_LABELS.get),
            "usual_start": st.column_config.NumberColumn("Usually starts", min_value=0, max_value=23, step=1, format="%d:00"),
            "window_start": st.column_config.NumberColumn("Allowed from", min_value=0, max_value=23, step=1, format="%d:00"),
            "window_end": st.column_config.NumberColumn("Allowed until", min_value=1, max_value=24, step=1, format="%d:00"),
        },
    )
    home.appliances = frame_to_appliances(edited)
    st.caption(
        "Summer is April to October. **Allowed from / until** only matter for flexible appliances: the plan keeps "
        "them inside that window, for example a geyser that must finish heating by 18:00."
    )

    library = appliance_library()
    with st.expander("Add an appliance"):
        options = list(library) + ["custom"]
        choice = st.selectbox(
            "Appliance",
            options,
            format_func=lambda k: library[k].name if k in library else "Something else, from its label",
            key="add_choice",
        )
        c1, c2 = st.columns(2)
        quantity = c1.number_input("How many", min_value=1, max_value=50, value=1, key="add_qty")
        custom_name = c2.text_input("Name, for something else", key="add_name", disabled=choice != "custom")
        if st.button("Add", key="add_button"):
            if choice == "custom":
                new = Appliance(
                    key=_new_key(home, "custom"),
                    name=custom_name.strip() or "Other appliance",
                    quantity=int(quantity),
                    power_w=100,
                    hours_summer=1,
                    hours_winter=1,
                )
            else:
                new = from_type(choice, int(quantity), key=_new_key(home, choice))
            home.appliances.append(new)
            state.bump_editors()
            st.rerun()
    if any(a.quantity == 0 for a in home.appliances) and st.button("Remove appliances set to 0", key="remove_zero"):
        home.appliances = [a for a in home.appliances if a.quantity > 0]
        state.bump_editors()
        st.rerun()

    problems = check_household(home, power_ranges())
    for problem in problems:
        st.warning(problem, icon=":material/warning:")

    summer = sum(a.daily_kwh(7) for a in home.appliances)
    winter = sum(a.daily_kwh(1) for a in home.appliances)
    c1, c2 = st.columns(2)
    c1.metric("Estimated use, summer", f"{summer:.1f} units a day", border=True, help="Before calibration and before solar")
    c2.metric("Estimated use, winter", f"{winter:.1f} units a day", border=True, help="Before calibration and before solar")

    st.subheader("Calibration")
    st.caption(
        "Your bills are the only measured data, so the app scales usage hours until its estimate imports as many "
        f"units as your bills show. If the factor falls outside {K_RANGE[0]}-{K_RANGE[1]}, it asks you to check "
        "the appliances instead of scaling."
    )
    results = calibrate(home)
    rows = []
    for season, result in results.items():
        if not result.bill_months:
            rows.append({"Season": season.title(), "Bills": "0", "Billed, units a day": "-", "Estimated, units a day": "-", "Factor": "-", "Status": "No bills"})
            continue
        rows.append(
            {
                "Season": season.title(),
                "Bills": str(len(result.bill_months)),
                "Billed, units a day": f"{result.billed_per_day:.1f}",
                "Estimated, units a day": f"{result.estimated_per_day:.1f}",
                "Factor": f"{result.k:.2f}",
                "Status": "Applied" if result.applied else "Check appliances",
            }
        )
    st.dataframe(pd.DataFrame(rows), hide_index=True)
    for result in results.values():
        if result.bill_months and not result.applied:
            st.warning(result.message, icon=":material/warning:")
        elif result.message:
            st.caption(result.message)
    st.caption("Estimated units are what the home would import from the grid, after its own solar.")
    st.page_link(state.PAGES["plan"], label="Next: today's plan", icon=":material/arrow_forward:")
