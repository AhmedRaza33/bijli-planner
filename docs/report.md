# Smart Home Energy Optimization System for Pakistan

**Project report** · Design and Analysis of Algorithms · December 2026

> **Every figure here is an estimate.** There is no live meter data: hour-by-hour use comes from each household's appliance list, scaled to match its past bills, and solar comes from multi-year averages. Tariff data: SRO 279(I)/2026 (uniform residential tariff, in force from 12 Feb 2026) and SRO 2356(I)/2026 (quarterly adjustment and export rates, 9 Dec 2026). A new calendar-year tariff is expected around January 2027.

## Abstract

Pakistani households pay very different prices for the same unit of electricity depending on when they use it, how much they use in the month, and whether it comes from the grid, from their own solar panels or from a battery. We built a web app, Bijli planner, that takes a household's connection, solar, battery, load-shedding hours and appliances (starting from its electricity bill, read in the browser), and plans each day so that the bill is as low as it can be without ever breaking a requirement the household set. The planner is a mixed-integer linear program solved with HiGHS, cross-checked by our own simplex method, branch and bound, greedy algorithms, dynamic programs and brute force. On the five sample homes, the plan saves Rs 3,198 a month in July and Rs 9,227 in December for a time-of-use home with 5 kW of solar, and nothing for slab-billed homes without solar, whose price is the same at every hour. We also prove that the scheduling problem is NP-hard (by reduction from PARTITION), show why Dijkstra's algorithm fails on the battery's shortest-path graph, and measure the running time of every algorithm against its theoretical bound.

## 1. The problem

A Pakistani household's electricity bill depends on:

- **Slabs.** Residential tariff A-1 charges by monthly units. Protected households (200 units or less in each of the last 6 months) get low rates; above that, every unit is charged at the rate of the slab the month ends in, so the bill jumps at slab limits.
- **Time of use.** Larger connections pay a peak and an off-peak rate. Peak hours move with the season (17:00–21:00 in December and 19:00–23:00 in July for the ex-WAPDA companies).
- **Solar.** Exported solar earns far less than imported grid energy costs. The design research found that using solar at home is worth 4–6 times exporting it, and that solar output in the evening peak is close to zero.
- **Load-shedding.** Many homes have a UPS or hybrid inverter with batteries. A UPS recharges from the grid; a hybrid can store solar.
- **Taxes and adjustments.** Fixed charges, the quarterly adjustment, the fuel charges adjustment, electricity duty, GST and the PTV fee all sit on top of the energy charge.

What a household controls is *when*: when the water motor, iron, washing machine and geyser run, when the battery charges and discharges, and whether the AC cools the room early, before the peak. The app answers "what should we do today, and what is it worth?".

## 2. Requirements and principles

From the project specification:

1. **Never violate an appliance's requirements.** Appliances run only in the hours the household allows, for exactly their usual total time; one-go appliances are never split; the import limit is never exceeded; the room is never warmer than with the usual AC pattern.
2. **Users can change every default** (appliance power, hours, battery data, duty, FCA, comfort value).
3. **Essential appliances stay separate from flexible ones.** Essential ones run exactly when the household said.
4. **Energy charges stay separate from the payable bill**, which adds fixed charges, adjustments and taxes.
5. **No outdated or unverified rates.** Every tariff has an effective date, a source and a status; the app shows them.
6. **Results are labelled as estimates** wherever money is shown.
7. **Incremental development**: a Streamlit MVP first, then the optimization core, then accuracy and slabs, then the website, then a redesign of the website on Next.js with bill reading, checked against the first website's results (section 8).

## 3. Data

| Data | Source | How it is kept |
|---|---|---|
| Residential tariff A-1 (slabs, protected and unprotected, TOU, fixed charges) | SRO 279(I)/2026, notified 12 Feb 2026 | Versioned JSON with effective dates and status `verified` |
| Quarterly adjustment (Rs 1.1948 a unit, Dec 2026–Feb 2027) and export rates (Jul–Sep 2026) | SRO 2356(I)/2026, 9 Dec 2026 | Same, with the months each applies to |
| Peak hours | NEPRA decision TCD.01/973-2025; K-Electric's tariff page for Karachi | By utility group and season |
| Hourly solar and outdoor temperature, six cities | PVGIS 5.3 (ERA5 2019–2023, 20° tilt facing south, 14% losses); typical-year temperatures | Hourly profiles by city and month, plus hazy (10th percentile) and clear (90th percentile) days |
| Appliance library, 18 types | Design research (typical wattages and hours), with English and Roman Urdu names | Editable defaults |
| Battery defaults | Victron Energy battery technology comparison (2015) | Lead-acid 80% round trip, 50% usable, 400 cycles; LiFePO4 95%, 80%, 3,000 cycles |
| Five sample homes | Designed to cover the cases: small protected, unprotected 300-unit, TOU with 5 kW solar, UPS with lead-acid, hybrid with lithium | Used by every test since the MVP |

New tariffs go through a **two-person workflow** on the admin page: one person creates a draft (usually copied from the version in force), the app validates it automatically (slab limits in order, positive rates, peak above off-peak, consistent dates, a named and linked source), and a *different* person verifies every number against the SRO before anyone can publish it. The admin page compares a draft with any version on file and checks each rate against the pasted text of the SRO with KMP string matching (section 6), so a mistyped number shows up as "not found".

## 4. System design

```
 Phone or desktop browser (Next.js + TypeScript + Tailwind + Recharts)
   │  household JSON from localStorage, X-Client-Id header; bills read on the device
   ▼
 Next.js server (web/) ── forwards /api/* to the planner
   ▼
 FastAPI backend (api/)
   │
   ├── planner: household + month ─► load model, calibration, solar, prices
   │                               ─► day problem ─► solver ─► schedule ─► two bills
   ├── what-if, bill check, calibration, algorithm demos
   ├── saved homes and plan history ─► SQLAlchemy ─► SQLite (PostgreSQL by DATABASE_URL)
   └── tariff admin (Bearer token) ─► draft ─► validate ─► verify ─► publish
```

- **Engine** (`bijli/`): pure Python with NumPy and SciPy, no web code. The same engine runs the Phase 1 Streamlit app and the website.
- **API** (`api/`): 27 routes under `/api`. Plans are computed per request from the household the browser sends, so planning needs no account.
- **Database**: 18 tables in three groups: reference data (tariff versions, rates, TOU windows, bill components, export rates, locations, hourly solar, appliance types), households (homes, appliances, bills, storage, outage windows) and results (optimization runs, per-slot results, schedule items, bill estimates). Reference tables are rebuilt from the versioned files at start-up and after each publish.
- **Privacy**: a household stays in the browser unless the user saves it; saved homes are filed under a random id that only that browser knows.
- **Security**: admin tokens come from `ADMIN_TOKENS` or are generated at random on first start (there are no default passwords), are compared in constant time, and the creator of a draft can never verify it.
- **Website** (`web/`, Next.js App Router with TypeScript and Tailwind): a home page, then setup from last month's bill or by hand in four steps, then Plan, Bill, What-if and Settings. Phone first (large tap targets, a bottom tab bar). Every chart has a "Show table" view, status colours always come with an icon and a label, and the light and dark themes were checked for colour-blind separation.

## 5. Models

**Load and calibration.** Each appliance has a power, hours a day in summer and winter, days a week, a role (essential, flexible, comfort) and a run mode (fixed, pausable, one-go, with an optional minimum run). Their sum gives an hourly load. Bisection on a usage factor k makes the estimate import as many units as the household's bills show, separately for summer and winter; if the factor would have to be very large or small, the app asks the user to check for a missing appliance instead of scaling it away.

**Prices.** For a slab home every unit in the month costs the rate of the slab the month ends in, so the marginal price is the same at every hour; for a TOU home it depends on the hour. Exports earn the net-billing or net-metering rate.

**Battery.** Charge and discharge limits, round-trip efficiency, usable depth, a reserve for load-shedding, the inverter's idle draw (40 W) and a wear cost per kWh cycled. Current habits use the inverter's own rule: a UPS recharges from the grid and runs only in outages; a hybrid uses solar, then battery, then grid.

**Room temperature.** A one-node model with a 4-hour time constant, calibrated so the usual AC pattern holds the usual setting. Pre-cooling may cool earlier, never warmer.

**Bill.** Slabs with the previous-slab benefit for protected homes, TOU rates, fixed charges per kW, the quarterly adjustment, the FCA (left out unless entered, because NEPRA sets it after each month), electricity duty, GST and the PTV fee, plus net billing or net metering. The bill is computed for the usual habits and for the plan; the plan's saving is the difference.

## 6. Algorithms

The full write-up, with formulations and correctness arguments, is in [algorithms.md](algorithms.md); the NP-hardness proof is in [np_hardness.md](np_hardness.md).

| Course topic | Where it is used | Algorithm | Cost |
|---|---|---|---|
| Efficiency, recurrences | Every experiment below | Log-log slopes of measured time against size | |
| Sorting | Greedy scheduler | Merge sort of price pieces (stable, by hand) | O(n log n) |
| Greedy | Fast planner | Cheapest pieces first per appliance (optimal for one load, exchange argument); sliding window for one-go loads | O(T log T) |
| Trees | Import limit | Segment tree with lazy propagation: range add, range minimum | O(log T) per operation |
| Dynamic programming | Battery | Min-plus DP over (slot, charge level); cyclic day tries every start | O(T L²), O(T L³) |
| Dynamic programming | Slab guard | Covering knapsack: fewest comfort points that save the units needed | O(K V) |
| Graphs, shortest paths | Battery | Layered graph with negative export edges: DAG order and Bellman-Ford work, Dijkstra does not | O(V + E), O(VE) |
| Linear programming | Planner, explanations | The day as an LP; our two-phase simplex; duals give the value of a unit each hour | |
| Branch and bound | Planner | Our branch and bound with SOS1 branching on start times | exponential worst case |
| String matching | Tariff admin, appliance search | KMP for SRO rows; Wagner-Fischer edit distance for misspelt and Roman Urdu names | O(n + m), O(n m) |
| NP-completeness | Theory | PARTITION ≤p fitting one-go appliances under a power limit; pseudo-polynomial subset-sum DP | |

Three results stand out:

- **The greedy is optimal for one pausable load but not for several.** Placing one load first can take the slot a later load needed. The tests keep a counterexample, and section 7.3 measures the gap on real homes.
- **Dijkstra's algorithm gives the wrong battery plan.** Exporting solar earns money, so the battery graph has negative edges. On the five-slot example the true cheapest plan earns Rs 32.52; Dijkstra settles a node too early and returns a plan that earns Rs 6.12. The DP's layer-by-layer order is exactly the DAG shortest-path algorithm, which is correct with negative edges.
- **Fitting one-go appliances under an import limit is NP-hard.** With two slots and a limit of half the total power, a plan exists exactly when the powers can be split into two equal halves (PARTITION). So the planner solves an NP-hard problem; a household's day is small enough for an exact MILP, and the greedy remains as a fast fallback.

## 7. Results

### 7.1 Sample homes

Monthly bill in rupees, from a typical day of the month: the payable amount with fixed charges and taxes (a negative figure is a credit).

| Home | July, usual | July, plan | Saving | December, usual | December, plan | Saving |
|---|---:|---:|---:|---:|---:|---:|
| Small protected home (Lahore) | 2,826 | 2,826 | 0 | 1,823 | 1,823 | 0 |
| Unprotected 300-unit home (Islamabad) | 20,246 | 20,246 | 0 | 9,616 | 9,616 | 0 |
| TOU home with 5 kW of solar (Lahore) | 36,764 | 33,566 | 3,198 | 16,701 | 7,474 | 9,227 |
| UPS home with lead-acid batteries (Multan) | 25,249 | 25,249 | 0 | 11,243 | 11,243 | 0 |
| Hybrid home with a lithium battery (Karachi) | 14,111 | 13,463 | 648 | −10,823 | −11,375 | 552 |

The zeros are a result, not a failure. A slab home without solar pays the same marginal price at every hour, so moving an appliance changes nothing, and the app says so ("your usual times are already the cheapest"). For those homes the slab guard (cutting a few units to stay under a slab limit) and the what-if screen are where the money is. A UPS that recharges from the grid at a flat price has nothing to gain from timing either.

### 7.2 What the plan changes

For the TOU solar home, every move takes a flexible appliance out of the evening peak and into solar hours:

| Month | Appliance | Usual | Planned | Saving |
|---|---|---|---|---:|
| July | Water motor | 19:00–19:50 | 12:00–12:50 | Rs 24 a day |
| July | Washing machine | 19:00–20:00 | 13:00–14:00 | Rs 19 a run |
| July | Iron | 20:00–20:30 | 12:00–12:30 | Rs 35 a day |
| July | AC in the lounge | usual pattern | pre-cools 12:00–16:00 and 18:00–19:00 | |
| December | Electric geyser | 18:00–19:55 | 12:00–12:30 and 1 h 20 min between 14:00 and 16:00 | Rs 146 a day |
| December | Iron | 20:00–20:30 | 13:00–13:30 | Rs 44 a day |
| December | Water motor | 19:00–20:15 | 13:00–13:55 and 15:00–15:25 | Rs 37 a day |
| December | Washing machine | 19:00–20:00 | 13:00–14:00 | Rs 19 a run |

December saves more, mainly because of the electric geyser: moving it into solar hours is worth about Rs 146 a day by itself, and it is not among July's moves. Solar that would otherwise be exported at a low rate now replaces peak-rate grid energy.

### 7.3 Exact methods against the fast ones

Objective in rupees for one day (money at marginal prices plus the small terms of section 1 of [algorithms.md](algorithms.md)); lower is better.

| Home | Month | Greedy + inverter rule | Greedy + battery DP (L = 40) | LP bound | MILP (exact) | Greedy gap |
|---|---|---:|---:|---:|---:|---:|
| Small protected | Jul | 75.6 | 75.6 | 75.6 | 75.6 | 0 |
| Small protected | Dec | 44.2 | 44.2 | 44.2 | 44.2 | 0 |
| Unprotected 300-unit | Jul | 505.3 | 505.3 | 505.3 | 505.3 | 0 |
| Unprotected 300-unit | Dec | 220.7 | 220.7 | 220.7 | 220.7 | 0 |
| TOU, 5 kW solar | Jul | 854.4 | 854.4 | 834.1 | 834.2 | 20.2 (2.4%) |
| TOU, 5 kW solar | Dec | 118.1 | 118.1 | 117.4 | 117.6 | 0.5 (0.4%) |
| UPS, lead-acid | Jul | 626.0 | 636.3 | 626.0 | 626.0 | 0 |
| UPS, lead-acid | Dec | 253.6 | 270.3 | 253.6 | 253.6 | 0 |
| Hybrid, lithium | Jul | 284.7 | 285.1 | 278.1 | 278.1 | 6.6 (2.4%) |
| Hybrid, lithium | Dec | −451.8 | −459.4 | −469.6 | −469.6 | 17.8 (3.8%) |

- The greedy is never better than the MILP and is within 4% here; the gap appears exactly where appliances, solar and battery interact (the TOU and hybrid homes). The LP bound is within Rs 0.2 of the MILP, so the integrality gap is small.
- The battery DP is exact only on its grid of charge levels. For the UPS home it is slightly worse than the simple rule at L = 40, and the gap closes as the grid gets finer:

| Charge levels L | 20 | 40 | 80 | 160 | 320 | MILP |
|---|---:|---:|---:|---:|---:|---:|
| UPS home, July | 656.93 | 636.28 | 631.12 | 628.54 | 627.25 | 625.99 |
| UPS home, December | 270.31 | 270.31 | 259.76 | 257.12 | 254.49 | 253.64 |

From L = 40 on, doubling L roughly halves the July gap (10.3, 5.1, 2.6, 1.3), as expected from rounding to a grid; the price is running time, which grows with L (section 7.5).

### 7.4 What-if

Twelve months planned twice, before and after a change. The costs are illustrative figures entered for the comparison, not market quotes.

| Home | Change | Cost entered | Bills for a year, before → after | Saving a year | Payback |
|---|---|---:|---|---:|---:|
| TOU home, Lahore | 3 kWp more panels (5 → 8 kWp), net billing | Rs 330,000 | 261,087 → 219,091 | Rs 41,996 | 7.9 years |
| Unprotected home, Islamabad | 3 kWp of panels (none before), net billing | Rs 330,000 | 179,586 → 97,112 | Rs 82,474 | 4.0 years |
| TOU home, Lahore | 5 kWh lithium battery on a hybrid inverter | Rs 350,000 | 261,087 → 226,195 | Rs 34,892 | 10.0 years |
| UPS home, Multan | Inverter AC instead of a 1-ton non-inverter AC | Rs 180,000 | 228,876 → 207,596 | Rs 21,280 | 8.5 years |

Panels pay back fastest for a high-use home with no solar, where their output replaces expensive slab units; on the TOU home, which already has 5 kWp, more of the extra output is exported at a low rate.

### 7.5 Running times

Measured with `python -m bijli.benchmarks` on an Intel laptop (Python 3.12.6); the slope is the log-log slope of time against size, so 1 means linear and 2 quadratic. Plots: `docs/benchmarks/*.png`, also on the app's Algorithms page.

| Experiment | Method | Smallest → largest | Slope |
|---|---|---|---:|
| A day, T = 24 → 96 slots | Greedy | 0.6 → 2.4 ms | 0.99 |
| | Greedy + battery DP | 0.6 → 2.4 ms | 1.06 |
| | LP relaxation (HiGHS) | 3.2 → 5.8 ms | 0.43 |
| | LP relaxation (our simplex, T ≤ 48) | 59 → 277 ms | 2.22 |
| | MILP (HiGHS) | 20 → 95 ms | 1.12 |
| | Branch and bound (ours) | 0.28 → 11.5 s | 2.68 |
| Battery DP, L = 20 → 160 levels | Any start (cyclic day) | 5.1 ms → 2.5 s | 3.07 |
| | Known start | 3.1 → 22.9 ms | 0.97 |
| Range updates and queries, n = 256 → 16,384 | Segment tree | 3.2 → 504 ms | 1.22 |
| | Plain array | 0.7 ms → 2.9 s | 1.99 |
| String matching, pattern m = 8 → 512 (text 20,001 characters) | KMP, comparisons | 39,994 → 39,490 | 0.00 |
| | Naive, comparisons | 159,952 → 9,978,880 | 0.99 |
| Edit distance, n = 50 → 800 | Wagner-Fischer | 0.4 → 121 ms | 2.05 |
| Merge sort, n = 1,000 → 64,000 | Ours | 1.2 → 137 ms | 1.14 |
| | Python's Timsort (C) | 0.06 → 7.7 ms | 1.15 |

| Exponential experiment | Method | Smallest → largest | Growth per step |
|---|---|---|---:|
| Slab guard, K = 4 → 18 actions | Covering DP | 0.013 → 0.118 ms | ×1.19 |
| | All subsets | 0.019 → 181 ms | ×1.95 |
| One-go appliances, 1 → 4 | Brute force over start times | 0.5 ms → 1.95 s | ×16.0 |
| | MILP (HiGHS) | 2.8 → 20 ms | ×1.75 |

The measurements match the theory: KMP's comparisons do not grow with the pattern, the naive scan's grow linearly in m (so n·m overall), the segment tree is n log n against the plain array's n², and the all-subsets slab guard doubles with each action. Two results need a note. The known-start battery DP should grow like L², but its inner minimum runs vectorised in NumPy, so at these sizes the per-slot overhead still dominates. Our simplex and branch and bound are far slower than HiGHS (dense tableau, no presolve or cutting planes), which is why HiGHS is the default and our versions are kept for teaching and cross-checking; branching rules also matter: SOS1 branching halved the nodes on the TOU home in December (1,351 against 2,657) but needed more in July (127 against 35).

## 8. Testing and verification

- **268 automated tests** (pytest, about 20 seconds): golden bills for the five sample homes checked by hand; property tests with Hypothesis on the schedulers (windows, total run time, one-go blocks and minimum runs always hold); every exact method against brute force on small days; our simplex and branch and bound against HiGHS, including duals; the battery DP against the MILP; the segment tree against a plain list; the Dijkstra counterexample; the covering DP against brute force on 300 random cases; KMP against naive search and Python's `str.find`; the NP reduction against the subset-sum DP on 40 random instances; the tariff workflow; and the API end to end (plans, bad inputs, saved homes private to each browser, the two-person admin rule).
- **Website checks**: ESLint, TypeScript strict mode, and 194 unit tests (Vitest): the bill reader on text, scanned and photographed bills, and the website's own helpers (number formats, chart scales, request building, setup defaults) against results recorded from the first website.
- **The redesign changed no result**: before the website was rebuilt on Next.js, every API request the screens make was recorded (65 plans, 21 planner settings, 463 quick bill checks, 12 what-ifs, the calibration, search and algorithm demos). After it, the same requests gave identical answers, and the new screens show the same numbers as the old ones (for example Rs 3,198 saved in July and Rs 9,227 in December for the TOU home with solar, and Rs 41,996 a year for 3 kWp more panels).
- **Continuous integration**: GitHub Actions runs the Python tests and the website's lint, type check, unit tests and build on every push, then builds the two Docker images, starts them together and checks that the website reaches the API.
- **In the browser**: each screen was checked on a phone-sized and a desktop window, in light and dark themes: the setup wizard from a blank home to a plan (with a UPS and a load-shedding hour), the five sample homes in July and December, the bill and what-if screens, saved homes and plan history, the Algorithms page, and the admin workflow (sign-in, draft, validate, the creator refused as verifier, a second admin verifying, the comparison and the SRO check, publishing). After the redesign: reading bills as text PDFs, scans and photos, with an empty file, a file that isn't a PDF inside and a PDF that isn't a bill; every page on a phone, a tablet and a desktop width; keyboard focus, labels, headings and colour contrast (WCAG AA in both themes); and the production build of the website.

## 9. Limitations

| Limitation | Effect | How the app handles it |
|---|---|---|
| No live metering | Hourly loads are estimated, so individual hours can be wrong | Calibration to bills, a weather range, and "estimate" labels |
| Solar is an average | A real day can differ (fog, smog, dust, cloud) | Hazy and clear days alongside the typical one |
| Tariffs change | Rates, adjustments and export credit change yearly, quarterly, monthly | Versioned data, the two-person admin workflow, the effective date on every result |
| Billing simplified | Billing-cycle dates, pro-rating, arrears and protected-status history are approximated | Assumptions listed in Settings |
| Simple physics | Constant appliance power, a one-node room, ageing only as a wear cost | Conservative defaults that users can change |
| Load-shedding is unpredictable | Outage hours are the user's estimate | A battery reserve and a separate load-shedding-day plan |
| Users must act | The app recommends; it doesn't switch anything | Short actions with a reason and a Done tick |
| Bill layouts differ | The bill reader can miss values on an unfamiliar layout or a blurry photo | Each value is marked as read, to check, worked out or not found; gaps stay blank, and nothing is used until the person confirms |
| NP-hard in general | Long horizons or many homes can be slow to solve exactly | HiGHS with a time limit, and the greedy fallback |

Also not tested on this machine: PostgreSQL (SQLite is what the tests use), the Docker images (Docker isn't installed here; CI builds them and starts them together) and a Vercel deployment.

## 10. Future work

- Smart plugs and relays to switch appliances automatically, and plug-in meters for measured appliance data.
- Inverter and smart-meter data for live feedback on savings, and day-ahead solar forecasts with replanning during the day.
- An Urdu interface, and reminders by SMS or WhatsApp.
- Automatic tariff monitoring, with OCR for scanned SROs and a person still verifying every value.
- Planning for apartment blocks and communities, including shared solar and EV charging.

## 11. Conclusion

The project turns a real, messy pricing problem into a small optimization problem that an exact solver handles in under a tenth of a second, and uses it to give households specific, explained actions. Along the way it touches every part of the course: sorting, greedy choice and its limits, trees, dynamic programming, shortest paths with negative edges, linear programming and duality, branch and bound, string matching, and NP-completeness, each checked against brute force or an independent solver and measured against its bound. The most useful finding for households is also the simplest: timing only pays when prices differ by hour (TOU tariffs, solar or a battery); for slab-billed homes the savings come from staying under a slab limit and from what-if decisions such as adding panels.

## References

1. NEPRA / Government of Pakistan, SRO 279(I)/2026, uniform residential tariff for calendar year 2026, notified 12 Feb 2026.
2. NEPRA / Government of Pakistan, SRO 2356(I)/2026, quarterly adjustment and export rates, 9 Dec 2026.
3. NEPRA, decision TCD.01/973-2025, peak hours for the ex-WAPDA distribution companies; K-Electric tariff page.
4. European Commission JRC, PVGIS 5.3 (ERA5 2019–2023), hourly solar radiation and typical-year temperatures.
5. Victron Energy, battery technology comparison, 2015.
6. Bureau of Energy Efficiency (India), AC set-point guidance (about 6% of energy per °C), used as an unverified assumption for Pakistan.
7. Huangfu, Q. and Hall, J. A. J., "Parallelizing the dual revised simplex method", *Mathematical Programming Computation* 10 (2018), the HiGHS solver used through SciPy.
8. Cormen, Leiserson, Rivest and Stein, *Introduction to Algorithms*, 4th ed., MIT Press, 2022 (shortest paths, dynamic programming, string matching, NP-completeness).

Every value's link and date is in `bijli/data/` and on the app's Settings page. How to run the project: [README](../README.md).
