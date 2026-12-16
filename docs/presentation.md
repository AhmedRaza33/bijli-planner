# Presentation: Bijli planner

Slide-by-slide outline for the final demo (about 15 minutes plus questions), with the live demo script at the end. Figures come from the app and from [report.md](report.md); all money figures are estimates under SRO 279(I)/2026 and SRO 2356(I)/2026.

---

## 1. Title

**Bijli planner: smart home energy optimization for Pakistan**
Design and Analysis of Algorithms project · team names · December 2026

## 2. The same unit, different prices

- Slabs: an unprotected Lahore home in July pays Rs 1,044 more in energy charges for its 301st unit than for 300 (Rs 1,410 more on the payable bill), because every unit moves to the higher slab.
- Time of use: peak hours 17:00–21:00 in December, 19:00–23:00 in July (ex-WAPDA companies).
- Solar: using it at home is worth 4–6 times exporting it.
- Load-shedding: UPS and hybrid batteries, with losses and wear.

*Say:* the household can't change the prices, but it can change *when*.

## 3. What we built

- A phone-first website: setup from last month's bill (read on the device, every value checked by the person) or by hand, today's plan with reasons, the bill line by line, what-if, sources, and a tariff admin page.
- Next.js + Tailwind + Recharts, FastAPI, SQLAlchemy (SQLite, PostgreSQL ready), Docker, GitHub Actions.
- Never breaks a requirement; every figure labelled as an estimate; every rate dated and sourced.

## 4. Live demo (5 minutes)

See the script below.

## 5. The model: one day as a MILP

- Slots t = 1..T (T = 24, 48 or 96). Decide when flexible loads run, battery charge and discharge, AC power.
- Constraints: energy balance each slot, appliance windows and total run time, one-go blocks (binary start variables), minimum runs, battery limits and end-of-day charge, import limit, room never warmer than usual.
- Objective: rupees at marginal prices + small terms (moving charge, wear, demand) + large penalties (unserved backed load, reserve, comfort).

## 6. The course in one project

| Topic | Where |
|---|---|
| Sorting | merge sort of price pieces |
| Greedy | cheapest slots first; sliding window |
| Trees | segment tree for the import limit |
| DP | battery levels; slab guard knapsack |
| Graphs | battery as a shortest path |
| LP | the day; our simplex; duals |
| B&B | our branch and bound (SOS1) |
| Strings | KMP on SROs; edit distance for Roman Urdu |
| NP | PARTITION reduction |

## 7. Greedy: optimal for one load, not for several

- One pausable load: cheapest pieces first is optimal (exchange argument).
- Several loads: placing one first can block another. Measured gap against the exact MILP on the sample homes: 0 to 3.8%, only where loads, solar and battery interact.

## 8. The battery is a shortest path, and Dijkstra gets it wrong

- Nodes (slot, charge level); exporting solar gives negative edges.
- Five-slot example: the best plan earns Rs 32.52. DAG order and Bellman-Ford find it; Dijkstra returns Rs 6.12.
- Our DP is the DAG shortest path: O(T L²) for a known start, O(T L³) for a cyclic day. Rounding to L levels costs a little: Rs 10.3 at L = 40, Rs 1.3 at L = 320 for the UPS home in July.

## 9. LP duals explain the plan

- The dual of slot t's energy balance = what one more kWh in slot t would cost.
- Below the grid price in solar hours, above it when the battery has to carry the load: the app plots it as "What one more unit costs".

## 10. Branch and bound, and why exact is hard

- Our branch and bound: depth-first, diving toward the LP; SOS1 branching on start times. Same optimum as HiGHS on every test.
- Branching rules matter: SOS1 halved the nodes in December (1,351 against 2,657) but needed more in July (127 against 35).
- NP-hard: two slots, limit = half the total power → a plan exists exactly when PARTITION has a solution. Weakly NP-hard: subset-sum DP in O(nS).

## 11. The slab guard: a covering knapsack

- Cut-backs (AC 1 °C warmer, an hour less of lights, a shorter geyser run…) each save u_k units for φ_k comfort points; save V units for the fewest points.
- f(k, v) = min(f(k−1, v), φ_k + f(k−1, max(0, v − u_k))), O(K V).
- Greedy by ratio fails: units [9, 5, 5], points [9, 6, 6], need 10 → greedy 15 points, DP 12.

## 12. Strings

- KMP finds tariff rows in an SRO's text so the admin page can check every rate: about 40,000 comparisons whatever the pattern length, against 10 million for naive search at m = 512.
- Edit distance matches misspelt and Roman Urdu names: "geezer" → electric geyser, "pankha" → ceiling fan.

## 13. Measured against the theory

Show `docs/benchmarks/segment_tree.png`, `battery_dp.png`, `string_matching.png` and `brute_force.png`.

- Segment tree slope 1.22 against 1.99 for a plain array; cyclic DP slope 3.07 in L; brute force ×16 per appliance against ×1.75 for HiGHS.
- Our simplex (slope 2.22) and branch and bound (2.68) against HiGHS (0.43, 1.12): why the engine uses HiGHS and keeps ours for checking.

## 14. Results

| Home | July saving | December saving |
|---|---:|---:|
| TOU home, 5 kW solar (Lahore) | Rs 3,198 | Rs 9,227 |
| Hybrid, lithium (Karachi) | Rs 648 | Rs 552 |
| Protected, unprotected, UPS | 0 | 0 |

- December's biggest move: the electric geyser into solar hours, about Rs 146 a day.
- Zero is a real answer: with one price at every hour, timing can't help; the slab guard and what-if can (3 kWp on the Islamabad home: Rs 82,474 a year, payback 4 years at an illustrative Rs 330,000).

## 15. How we know it's right

- 268 automated tests: hand-checked golden bills, property tests, every exact method against brute force, ours against HiGHS, the API end to end.
- 194 website tests, including the bill reader; the website redesign re-ran every recorded API request and got identical answers.
- CI on every push (tests, lint, type check, build, both Docker images started together); manual checks on phone, tablet and desktop, light and dark.
- Two-person rule for every new tariff.

## 16. Limits and next steps

- Estimates without a meter; average weather; tariffs change (CY2027 expected in January).
- Next: smart plugs, inverter and meter data, solar forecasts with replanning, Urdu interface, SMS reminders.

## 17. Questions

---

## Demo script

Beforehand, run the API (`python -m uvicorn api.main:app --port 8000`) and the website (`cd web; npm run build; npm start`), then open http://localhost:3000 in a phone-sized window.

1. **Home page → Try a sample home → "TOU home with 5 kW of solar (Lahore)".** The plan opens on the current month. Point at the estimate notice and the tariff date.
2. **Plan: pick July in the month box.** Read two actions and open one "Why?". Show the day chart: load bars, the solar curve, the peak band. Tick one action Done.
3. **Switch the month to December.** The geyser moves into solar hours; the saving is Rs 9,227 a month.
4. **Bill tab.** The plan against usual habits, line by line; the weather range; the sources.
5. **What-if.** 3 kWp more panels: Rs 41,996 a year, payback 7.9 years at the entered cost.
6. **Algorithms page.** The Dijkstra graph (Rs 32.52 against Rs 6.12), the partition demo, two benchmark plots.
7. **Start from a bill.** On Start, read a bill (a PDF or a photo): show how each value is marked (read, check this, worked out, not found), the checks, and that nothing is used until it's confirmed.
8. **If time allows:** start a new home by hand, search "pankha" and "pani ki motor" in the appliance step; or show the admin page refusing a draft's creator as its verifier.
