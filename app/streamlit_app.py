"""Entry point: streamlit run app/streamlit_app.py"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import streamlit as st  # noqa: E402

from app import state  # noqa: E402
from app.views import appliances, bill, connection, plan, solar, sources, start  # noqa: E402

st.set_page_config(page_title="Bijli planner", page_icon=":material/bolt:", layout="centered")
state.init()

pages = {
    "start": st.Page(start.render, title="Start", icon=":material/home:", url_path="start", default=True),
    "connection": st.Page(connection.render, title="Connection", icon=":material/electrical_services:", url_path="connection"),
    "solar": st.Page(solar.render, title="Solar", icon=":material/solar_power:", url_path="solar"),
    "appliances": st.Page(appliances.render, title="Appliances", icon=":material/kitchen:", url_path="appliances"),
    "plan": st.Page(plan.render, title="Plan", icon=":material/schedule:", url_path="plan"),
    "bill": st.Page(bill.render, title="Bill", icon=":material/receipt_long:", url_path="bill"),
    "sources": st.Page(sources.render, title="Sources", icon=":material/menu_book:", url_path="sources"),
}
state.PAGES.update(pages)
st.navigation(list(pages.values()), position="top").run()
