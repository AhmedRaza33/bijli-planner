# Algorithms in the Bijli planner

This is the technical part of the report: the problem, the model, and each algorithm with its correctness argument, its cost, and what we measured. Timings are medians from `python -m bijli.benchmarks` (results in `docs/benchmarks/results.json`, plots beside it) on an Intel laptop with Python 3.12.

## 1. The problem

A day is cut into T slots of Δ hours (T = 24, 48 or 96). In slot t the home has a fixed demand D_t (appliances that run when the household says), solar S_t, a grid price p_t (flat, slab-marginal or time-of-use) and a flag for whether the grid is on (load-shedding). The planner decides:

- when each **flexible** appliance runs, inside the hours the household allowed: *pausable* ones (a water motor) can run in pieces, *one-go* ones (a washing machine) must run in one block once started, and pausable ones may have a *minimum run* (no 5-minute bursts);
- when the **battery** charges (from solar or grid) and discharges, between its floor and its capacity, within its power limits, and with round-trip losses;
- how hard each **AC** cools when pre-cooling is allowed, through a room-temperature model, so the room is never warmer than with the household's usual pattern while the AC is on.

The cost to minimize is the money for the day (imports at p_t minus exports at the export rate), plus small terms that keep the plan honest: a charge per hour an appliance is moved from its usual time (so nothing moves for no gain), battery wear (price ÷ (cycles × usable kWh)), a TOU demand charge on the day's highest import, and large penalties for leaving the backed-up circuit without power, dipping below the battery reserve, or breaking comfort. Every method below minimizes exactly this objective (`optimize/simulate.py: objective_parts`), so their answers can be compared.

**Requirements are constraints, not costs.** A plan never runs an appliance outside its window, never runs it for a different total time, never splits a one-go run, and never exceeds the import limit. `simulate.check_plan` verifies this for every plan in the tests and on every request (the site reports any violation instead of hiding it).

## 2. The exact model: LP and MILP

`optimize/lp_model.py` writes the day as

```
minimize   c·z   subject to   A_eq z = b_eq,  A_ub z ≤ b_ub,  lb ≤ z ≤ ub,  some z integer
```

with, for every slot t: grid import g_t, export e_t, curtailed solar q_t, unserved backed-up load u_t, solar into the battery cs_t, grid into the battery h_t, discharge d_t, battery level b_t, the share x_it of slot t a pausable load i runs, a binary y_js for "one-go load j starts in slot s", AC power a_kt and room temperature θ_kt, and the day's highest import M. The energy balance of slot t is

```
g_t + d_t + u_t − q_t − cs_t − e_t − Σ_i P_i x_it − Σ_j (run of j in t)/Δ − Σ_k a_kt = D_t − S_t
```

and the battery follows b_t = b_{t−1} + Δ(η_c(cs_t + h_t) − d_t/η_d), ending the day with at least the charge it started with (b_T ≥ b_0), so the plan can repeat day after day. The room follows θ_t = θ_{t−1} + (Δ/τ)(T_out,t − θ_{t−1}) − κ a_t Δ with τ = 4 h, and κ set so the usual AC pattern holds the usual setting.

**Duals.** At the optimum, the dual λ_t of slot t's energy balance, divided by Δ, is what one more kWh of demand in slot t would add to the day's cost. The site plots it against the grid price ("What one more unit costs"): it falls below the price in solar hours, when the extra unit would otherwise be exported or curtailed, and rises above it when the battery has to carry the load. After a MILP, the duals come from the LP left when the integers are fixed at their optimal values.

Without one-go loads and minimum runs the model is a pure LP (polynomial). With them it is a MILP, and section 9 shows the problem is NP-hard.

## 3. Our simplex (`optimize/simplex.py`)

A two-phase tableau simplex. Phase 1 adds artificial variables and minimizes their sum to find a feasible basis (or prove there is none); phase 2 optimizes c·z. Pivoting uses Dantzig's rule (most negative reduced cost) and switches to Bland's rule (lowest index) after 50 degenerate pivots in a row, which guarantees termination. The duals come from the final basis, y = c_B B⁻¹, in the same sign convention as HiGHS.

- Correctness: tested against HiGHS on random LPs and on real day problems (same objective to 1e-6).
- Cost: each pivot is O(mn) on the dense tableau; the number of pivots is exponential in the worst case (Klee–Minty) but small in practice.
- Measured: slope **2.22** in T (59 ms at T = 24, 277 ms at T = 48), against 0.43 for HiGHS, which works on the sparse matrix. The site allows our simplex only with one-hour slots.

## 4. Our branch and bound (`optimize/branch_bound.py`)

Depth-first branch and bound over the LP relaxation:

1. Solve the node's LP, with our simplex (the default) or, on the site, HiGHS for speed. Prune if infeasible, or if its bound is no better than the incumbent (tolerance 1e-6 + 1e-9·|incumbent|).
2. If the solution is integral, it is the new incumbent.
3. Otherwise branch. Each one-go appliance's start variables form an **SOS1** group (exactly one is 1), so we first branch on the most split group: cut its start times at the LP's mean start, "start before s" or "start at or after s", and dive toward the side with more LP weight. This splits the search evenly instead of fixing one binary at a time. Then most-fractional branching for anything left.

- Correctness: same optimum as HiGHS MILP on every test case.
- Cost: exponential in the worst case. No branching rule wins everywhere: on the TOU solar home, SOS1 branching halved the nodes in December (1,351 against 2,657 with plain branching) but needed more in July (127 against 35).
- Measured: slope **2.68** in T, 11.5 s at T = 96, against HiGHS MILP's 1.12 (95 ms). HiGHS adds presolve, cutting planes and heuristics, which is why it is the default.

## 5. Greedy (`optimize/greedy.py`) with a segment tree (`optimize/segment_tree.py`)

The fast method. Each slot offers its energy in pieces: first the solar the home isn't using, at the export rate it would otherwise earn (or zero), then grid energy at the grid price. Appliances are placed one at a time, one-go loads first, largest energy first:

- A **pausable** load takes the cheapest pieces inside its window until its energy is met (pieces sorted by our merge sort, `optimize/sorting.py`). For one load this is optimal by an exchange argument: any plan that uses a dearer piece while a cheaper one in the window is free can swap them and not get worse.
- A **one-go** load slides a window of its run length over its allowed hours using prefix sums of the slot costs: O(T).
- A load with a **minimum run** keeps the cheapest-pieces answer if every block is long enough; otherwise it is placed as one even run over the fewest slots.

The import limit is enforced with a **segment tree with lazy propagation** over the slots' headroom: placing a load is a range add, and "does it fit here?" is a range minimum, both O(log T).

- With several loads the greedy is a heuristic: placing one load first can block a better spot for the next. The tests keep a counterexample, and the site's default exact method shows the gap.
- Cost: O(T log T) per load. Measured: slope **0.99** in T (0.6 ms at T = 24, 2.4 ms at T = 96). The segment tree's slope is **1.22** for n operations on n slots (n log n), against **1.99** for a plain array (n²).

## 6. Battery dynamic programming (`optimize/battery_dp.py`) and the inverter rule (`battery_rule.py`)

With the appliance plan fixed, the battery problem is: choose the charge level at the end of each slot from L levels between the floor and the capacity. Let f_t(ℓ) be the cheapest cost of slots 1..t ending at level ℓ:

```
f_t(ℓ) = min over ℓ' of [ f_{t−1}(ℓ') + cost_t(ℓ' → ℓ) ]
```

where cost_t charges the grid energy needed (with charge losses), credits what the discharge saves, and is infinite when the step exceeds the power limits or the grid is off and the battery can't carry the backed circuit. This is a min-plus matrix-vector product per slot.

- Known start level: O(T L²). The day is cyclic (the battery must end where it started), so the exact version tries every start: O(T L³).
- Measured: slope **3.07** in L for the cyclic day and **0.97** for a known start. The known start should grow like L², but its inner minimum runs vectorized in numpy, so at L ≤ 160 the per-slot overhead still dominates.
- "Current habits" use the **inverter's own rule** instead (`battery_rule.py`): a UPS recharges from the grid and discharges only in load-shedding; a hybrid uses solar first, then battery, then grid. The plan's saving is measured against this.

## 7. Shortest paths: why not Dijkstra (`optimize/graph.py`)

The battery DP is a shortest path in a layered graph: node (t, ℓ) for "level ℓ at the end of slot t", an edge to (t+1, ℓ') costing that step. Selling spare solar earns money, so some edges are **negative**. On the five-slot example on the Algorithms page:

| Method | Result |
|---|---|
| DAG order (relax layer by layer) | −Rs 32.52, correct, O(V + E) |
| Bellman-Ford | −Rs 32.52, correct, 2 passes, O(VE) |
| Dijkstra | −Rs 6.12, **wrong**: it settles a node the first time it is reached, which is only safe without negative edges |
| Dijkstra after adding Rs 48.78 to every edge | −Rs 32.52, correct here, because every start-to-end path has the same number of edges, so the shift adds the same amount to all of them |

The graph is a DAG, so the DP's layer order is the right algorithm: it is exactly the DAG shortest path.

## 8. The slab guard: a covering knapsack (`slab_guard.py`)

Slab tariffs jump when a month crosses a boundary (protected homes lose the protected rate above 200 units). When the planned month is just over a limit, the guard offers small cut-backs: an AC 1 °C warmer (assumption S1: about 6% of its energy per degree), an hour less of fans, lights or TV, a shorter geyser run, one wash or ironing day less. Each saves u_k units and costs φ_k comfort points; we want at least V units for the fewest points:

```
f(k, v) = min( f(k−1, v),  φ_k + f(k−1, max(0, v − u_k)) ),   f(0, 0) = 0,  f(0, v > 0) = ∞
```

- O(K·V) time and space; the chosen set is read back from where f(k, v) ≠ f(k−1, v). Tested against brute force on 300 random cases.
- Greedy by units-per-point is not optimal: units [9, 5, 5], points [9, 6, 6], need 10 → greedy takes 9 (best ratio) and then 5: 15 points; the DP takes 5 + 5: 12 points.
- The guard recommends the set only if the bill saving is worth more than the comfort (points × Rs 100 a month, changeable), and says so when no set of small changes can reach the limit.
- Measured: the DP grows ×1.19 per added action; trying all subsets grows ×1.95 per action (2^K).

## 9. NP-hardness (`optimize/np_hard.py`, full proof in `np_hardness.md`)

ONE-GO-FIT: given one-go appliances with powers a_i, each running one slot, a horizon of T slots and an import limit P, does a plan exist that keeps every slot's load within P? PARTITION (can a multiset of positive integers be split into two halves with equal sums?) reduces to it in polynomial time: two slots, a_i kW appliances, limit S/2 where S = Σa_i. A plan exists exactly when the numbers split evenly. So ONE-GO-FIT is NP-complete (a plan is a certificate checkable in O(nT)), and the planner's MILP solves an NP-hard problem.

The reduction uses numbers as large as S, so it shows only *weak* NP-hardness: a pseudo-polynomial subset-sum DP, O(nS), solves the two-slot case. The site runs the reduction on [3, 1, 1, 2, 2, 1] and checks the planner against the DP; the tests do so on random instances. Brute force over start times grows ×16 per appliance; HiGHS MILP ×1.75.

## 10. Strings (`text.py`)

- **KMP** finds tariff rows ("001-100 Units", "Peak", …) in the text of an SRO, case- and space-insensitively, so the admin page can check that every rate in a draft appears on the right row. The prefix function makes the scan O(n + m): the text pointer never moves back. On the worst case for naive search (a text of 20,000 a's then b, a pattern of m − 1 a's then b) KMP makes about 40,000 comparisons whatever m is (slope 0.00), and the naive scan about n·m (slope 0.99; 10 million at m = 512).
- **Edit distance** (Wagner–Fischer, two rows, O(nm) time and O(min(n, m)) space) matches misspelt and Roman Urdu appliance names to the library: "geezer" → electric geyser, "pani ki motor" → water motor. Measured slope 2.05 in the string length.

## 11. Which method when

| Method | Exact? | Where it is used |
|---|---|---|
| MILP (HiGHS) | yes | the site's default; 20–100 ms a day |
| Branch and bound (ours) | yes | teaching, compared with HiGHS; one-hour slots on the site |
| LP relaxation (HiGHS or ours) | lower bound | duals for the "why"; teaching |
| Greedy + inverter rule | no | the fast baseline; also how "current habits" run the battery |
| Greedy + battery DP | no (exact for the battery given the appliances) | compares the battery part alone |
| Brute force | yes | ground truth in the tests only |

## 12. Testing the algorithms

- Every exact method against brute force on small random days; our simplex and branch and bound against HiGHS.
- Property tests (Hypothesis) on the schedulers: windows, total run time, one-go blocks and minimum runs always hold.
- The greedy is never better than the exact methods; the exact ones never lose to the greedy.
- Covering DP against brute force (300 cases), the greedy counterexample, KMP against naive search and Python's `str.find` (20 seeds), edit-distance cases, the NP reduction against subset-sum DP.
