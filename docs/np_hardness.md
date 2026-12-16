# Why the exact planner can take exponential time

The day planner has to place **one-go appliances** (a washing machine cycle, an ironing session) that run without a break, under the household's **import limit** (its sanctioned load or a breaker). This note proves that even deciding whether such loads *fit* is NP-complete, so no known algorithm solves every instance in polynomial time. That is why the app runs a greedy heuristic beside the exact MILP, and why our own branch and bound can explode on hard inputs.

## The decision problem

**ONE-GO-FIT.** Given *T* time slots of length Δ, an import limit *G* kW, fixed load *D_t* in each slot, and one-go loads *j = 1..n*, each with power *p_j*, a run of *d_j* slots and an allowed window, is there a start time for every load such that, in every slot *t*,

  D_t + Σ (power of loads running in t) ≤ G ?

(No solar and no battery: adding them only makes the general planner harder.)

## ONE-GO-FIT is in NP

A certificate is the list of start times. Checking it means adding each load's power into the slots it covers and comparing each slot with *G*: O(Σ d_j + T) time, polynomial in the input size.

## PARTITION reduces to ONE-GO-FIT

**PARTITION** (NP-complete, Karp 1972): given positive integers *a_1, ..., a_n* with sum *S*, is there a subset whose sum is exactly *S/2*?

Given a PARTITION instance, build in O(n) time:

- *T* = 2 slots of one hour, *D_1 = D_2 = 0*, no solar, a flat price;
- the import limit *G = S/2* kW;
- for each *a_i*, a one-go load of *p_i = a_i* kW lasting one slot, allowed in either slot.

**If the numbers can be partitioned**, put the loads of one half in slot 1 and the rest in slot 2. Each slot then carries exactly *S/2 = G* kW, so the plan fits.

**If the plan fits**, every load runs in exactly one slot, so the two slot totals add up to *S*. Each is at most *G = S/2*, so each is exactly *S/2*, and the loads in slot 1 form a subset summing to *S/2*: a partition.

So the PARTITION instance is a yes-instance exactly when the built day is feasible. Since PARTITION is NP-complete and the reduction is polynomial, ONE-GO-FIT is NP-complete. Minimising the cost of a day with one-go loads and an import limit is therefore **NP-hard**: an algorithm for the optimisation problem would answer the feasibility question too.

## How hard, exactly

- **Two slots: weakly NP-hard.** A subset-sum dynamic program decides PARTITION in O(n·S) time. That is *pseudo-polynomial*: polynomial in the value *S*, but *S* can be exponential in the number of bits needed to write the input.
- **Many slots: strongly NP-hard.** With *T* slots of equal limit and one-slot loads, ONE-GO-FIT is bin packing with *T* bins, which is NP-hard even when the numbers are small (by reduction from 3-PARTITION, Garey and Johnson 1979). No pseudo-polynomial algorithm exists unless P = NP.
- **Without one-go loads and without minimum run times** every variable is continuous, the model is a linear program, and it is solved in polynomial time (interior-point methods; the simplex method is fast in practice). The hardness comes entirely from the whole-number choices.

## What the code does about it

| Method | Guarantee | Cost |
|---|---|---|
| Greedy (one-go loads by sliding window, others cheapest-energy first) | Feasible when it says so; not always optimal | O(n T log T) |
| LP relaxation (HiGHS or our simplex) | A lower bound on the true cost | Polynomial (in practice) |
| MILP (HiGHS) | Optimal | Exponential in the worst case; milliseconds on real homes |
| Our branch and bound | Optimal | Exponential in the worst case; SOS1 branching on start times keeps trees small |
| Brute force | Optimal | O(T^n) placements |

The reduction is runnable: `bijli.optimize.np_hard.partition_day(numbers)` builds the day, and `tests/test_np_hard.py` checks on random instances that the planner finds a feasible plan exactly when the brute-force and DP partition solvers find a partition.

## References

- R. M. Karp, "Reducibility among combinatorial problems", *Complexity of Computer Computations*, 1972.
- M. R. Garey and D. S. Johnson, *Computers and Intractability*, W. H. Freeman, 1979 (3-PARTITION; bin packing is strongly NP-hard).
- T. H. Cormen et al., *Introduction to Algorithms*, 4th ed., MIT Press, 2022, chapter 34.
