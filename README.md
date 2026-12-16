# Bijli planner: smart home energy optimization for Pakistan

A Design and Analysis of Algorithms course project. For a Pakistani household it works out when to run the appliances that can wait (water motor, iron, washing machine, geyser), when to charge and use a UPS or hybrid-inverter battery, and when to pre-cool with the AC, so the electricity bill is as low as it can be under the current NEPRA tariff, without ever breaking a requirement the household set.

Every figure is an **estimate**: there is no live meter data, so hour-by-hour use comes from the appliance list, scaled to match the household's past bills.

## What it does

| Screen | What you get |
|---|---|
| Welcome | Quick bill check or full plan, five sample homes, the estimate notice |
| Quick bill check | Every line of a bill from the units on it, with the tariff and its source |
| Setup wizard (5 steps) | Start; connection; solar, battery and load-shedding; appliances (search in English or Roman Urdu, with a running total of units); past bills, with calibration |
| Plan | The day in time order with a reason ("Why?") and a Done tick for every action; the day chart (load bars, solar curve, peak and load-shedding bands); grid power, battery charge and room temperature against your usual day; the solver's view (objective parts, the price of one more unit from LP duals) |
| Bill | Your bill with the plan against your usual habits, line by line; the weather range; the slab guard (the cheapest cut-backs that keep you under a slab, chosen by DP) |
| What-if | Twelve months, planned twice: more panels, a battery, inverter ACs, or another tariff version, with yearly saving and payback |
| Settings and sources | Planner method and slot length, theme, save homes and plan history to the server, tariff versions with effective dates and links, every assumption |
| Algorithms | Where each course topic is used, the Dijkstra counterexample drawn as a graph, greedy vs DP, the NP-hardness reduction, and measured running times |
| Tariff admin | Draft, validate, verify (a second person) and publish a new tariff; check every rate against the SRO's text with KMP |

The site is built for phones first (large tap targets, a bottom tab bar), works on desktop, and has light and dark themes.

## Run it

You need Python 3.12 and Node.js 22.12 or later (or 20.19).

```powershell
pip install -r requirements.txt
```

```powershell
cd web; npm install; npm run build; cd ..
```

```powershell
python -m uvicorn api.main:app --port 8000
```

Open http://localhost:8000. The API's own documentation is at http://localhost:8000/docs.

While changing the website, run the API as above and the Vite dev server beside it (it forwards `/api` to port 8000):

```powershell
cd web; npm run dev
```

The Phase 1 Streamlit app still works and uses the same engine and database:

```powershell
python -m streamlit run app/streamlit_app.py
```

### With Docker

```powershell
docker compose up --build
```

This builds the website, installs only the server's packages, and keeps the database in a volume. `docker compose --profile postgres up` adds PostgreSQL (set `POSTGRES_PASSWORD` and `DATABASE_URL` in a `.env` file). The Docker files have not been run on this machine (Docker isn't installed here); CI builds the image.

### Settings

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | SQLite file `local_data/bijli.db` | Any SQLAlchemy URL, for example `postgresql+psycopg://user:password@host/bijli` |
| `ADMIN_TOKENS` | two random tokens written to `local_data/admin_tokens.json` on first start | `name:token,name:token` for the tariff admin page; there are no default passwords |
| `BIJLI_LOCAL_DATA` | `local_data/` | Where the database, published tariffs, drafts and tokens live |
| `BIJLI_WEB_DIST` | `web/dist` | The built website the server hands out |

Households live in the browser (localStorage) and are sent with each request, so planning needs no account. "Save" in Settings also files a home in the database under a random id only that browser knows.

## Tests

```powershell
python -m pytest
```

265 tests: golden bills for the five sample homes, property tests (Hypothesis) for the schedulers, every exact solver against brute force, our simplex and branch and bound against HiGHS, the NP-hardness reduction against subset-sum DP, the slab-guard DP against brute force, KMP against naive search, the tariff workflow, and the API end to end.

```powershell
cd web; npm run build
```

type-checks (TypeScript strict) and builds the website. GitHub Actions runs both, then builds the Docker image (`.github/workflows/ci.yml`).

```powershell
python -m bijli.benchmarks
```

re-measures every algorithm and redraws `docs/benchmarks/*.png` (about a minute; `--quick` for a smoke run).

## Algorithms (the DAA part)

| Topic | Where | What | Cost | Measured |
|---|---|---|---|---|
| Sorting | `optimize/sorting.py` | Merge sort of price pieces, by hand | O(n log n) | slope 1.14 |
| Greedy | `optimize/greedy.py` | Cheapest slots first per appliance; one-go loads by sliding window; minimum run times | O(T log T) per load | slope 0.99 in T |
| Trees | `optimize/segment_tree.py` | Segment tree with lazy propagation for power headroom (range add, range min) | O(log T) per operation | slope 1.22 vs 1.99 for a plain array |
| Dynamic programming | `optimize/battery_dp.py` | Battery charge levels over the day, min-plus; cyclic day tries every start | O(T L²), cyclic O(T L³) | slopes 0.97 and 3.07 in L |
| Dynamic programming | `slab_guard.py` | Covering knapsack: fewest comfort points that save the units needed; greedy counterexample | O(K V) | ×1.19 per action vs ×1.95 for all subsets |
| Graphs | `optimize/graph.py` | Battery as a layered graph with negative export edges: DAG order and Bellman-Ford are right, Dijkstra is not | O(V + E), O(VE) | |
| Linear programming | `optimize/lp_model.py`, `simplex.py` | The day as an LP; our two-phase simplex (Dantzig, then Bland), and HiGHS; duals give the value of a unit each hour | | slope 2.22 (ours), 0.43 (HiGHS) |
| Integer programming | `optimize/branch_bound.py`, `highs.py` | One-go starts and minimum runs need integers: our branch and bound (SOS1 branching) and HiGHS MILP | exponential worst case | slope 2.68 (ours), 1.12 (HiGHS) |
| Strings | `text.py` | KMP for tariff rows in an SRO; Wagner-Fischer edit distance for misspelt and Roman Urdu appliance names | O(n + m), O(nm) | KMP flat in m; naive slope 0.99 |
| NP-completeness | `optimize/np_hard.py`, `docs/np_hardness.md` | PARTITION reduces to fitting one-go appliances under a power limit; pseudo-polynomial subset-sum DP | | brute force ×16 per appliance |

The MILP (HiGHS) is the default planner: it is exact and plans a sample home's day in under 100 ms. The others are kept to compare in Settings and on the Algorithms page. Details: [docs/algorithms.md](docs/algorithms.md); the proof: [docs/np_hardness.md](docs/np_hardness.md); the full write-up: [docs/report.md](docs/report.md); slides: [docs/presentation.md](docs/presentation.md).

## Project layout

```
bijli/              the engine (no web code inside)
  data/             tariff versions, peak windows, adjustments, export rates, appliances, PVGIS solar and temperatures, sample homes
  tariffs/          tariff repository, bill calculator, admin workflow (draft, validate, verify, publish)
  models/           household, appliances, solar, load, prices, battery, room temperature
  optimize/         problem, LP/MILP model, simplex, branch and bound, greedy, battery DP and rule, segment tree, graphs, NP-hardness
  planner.py        household and month in; the day plan, actions with reasons, and both bills out
  calibration.py    scaling usage to the bills, by season
  slab_guard.py     covering-knapsack DP for staying under a slab
  whatif.py         twelve-month comparisons
  text.py           KMP, edit distance, appliance search, SRO row finder
  benchmarks.py     timing experiments and plots
  db.py, storage.py SQLAlchemy tables (reference data, households, results) and the store
api/                FastAPI backend: plans, bills, what-if, saved homes, algorithms, tariff admin; serves the website
web/                React 19 + TypeScript + Vite + Recharts website
app/                Phase 1 Streamlit app
docs/               report, algorithms, NP-hardness proof, slides, benchmark results and plots
tests/              pytest suite
```

## Data and sources

- Tariff: SRO 279(I)/2026 (uniform residential tariff A-1, calendar year 2026), notified and in force from 12 Feb 2026. Status: verified. A new calendar-year tariff is expected around January 2027: enter it on the admin page (two people must sign off) before relying on later months.
- Quarterly adjustment Rs 1.1948 a unit on Dec 2026–Feb 2027 bills, and export rates for Jul–Sep 2026: SRO 2356(I)/2026, 9 Dec 2026.
- Peak hours: NEPRA decision TCD.01/973-2025 for ex-WAPDA companies; the K-Electric tariff page for Karachi.
- Solar and outdoor temperature: PVGIS 5.3 (ERA5 2019–2023, 20° tilt facing south, 14% losses) for six cities.
- Battery defaults: Victron Energy's battery comparison (2015).

Every value lives in `bijli/data/` with its source link and dates; Settings shows them all.

## Assumptions to know about

- Protected status uses the commonly applied rule (200 units or less in each of the last 6 months); the SRO doesn't restate it.
- GST is charged on energy, fixed charges and adjustments. Electricity duty defaults to 1.5% for K-Electric and 0% elsewhere; users can change it. The fuel charges adjustment is left out unless you enter it, because NEPRA sets it after each month.
- Battery: lead-acid 80% round trip, 50% usable, 400 cycles; LiFePO4 95%, 80%, 3,000 cycles; the inverter draws 40 W when idle. Users can enter their own figures.
- Room temperature follows a one-node model with a 4-hour time constant; an inverter AC can run about 30% above its average power. Pre-cooling never lets the room get warmer than with the usual AC pattern.
- Each 1 °C higher on an AC saves about 6% of its energy (BEE India, not verified for Pakistan); a comfort point is worth Rs 100 a month unless changed.
- The plan describes an average day of the month; load-shedding days and normal days are mixed by how many days a week the outages happen.

## Limits

- Estimates only: no smart-meter data, and weather is a typical, hazy or clear day, not a forecast.
- PostgreSQL and the Docker image are configured but were not run here; SQLite is what the tests use.
- Our own simplex and branch and bound are teaching versions; the site limits them to one-hour slots.
