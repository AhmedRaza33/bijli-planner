"""Our own two-phase simplex method, checked against HiGHS.

Solves  minimize c.x  subject to  A_ub x <= b_ub,  A_eq x = b_eq,  lb <= x <= ub.

1. Standard form: shift each variable to its lower bound (x = lb + x'),
   turn a finite upper bound into a row x' <= ub - lb, split free variables,
   add a slack to every <= row, and flip rows so every right side is >= 0.
2. Phase 1 adds an artificial variable to every row without a ready-made
   basic slack and minimizes their sum. A positive minimum means no
   feasible point exists.
3. Phase 2 minimizes the real cost from that feasible basis.

Each pivot updates a dense tableau in O(m n). Dantzig's rule (most negative
reduced cost) is fast in practice but can cycle on degenerate problems, so
after 50 pivots in a row that don't move the objective we switch to
Bland's rule (lowest index enters, ties leave by lowest index), which
provably never cycles. rule="bland" uses Bland's rule from the start.

The duals come from the final basis B: y = c_B B^-1, mapped back to the
original rows as d(objective)/d(right-hand side), the same convention
HiGHS uses, so the two can be compared row by row.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import sparse


@dataclass
class SimplexResult:
    status: str  # "optimal", "infeasible", "unbounded" or "limit"
    x: np.ndarray | None
    objective: float
    duals_eq: np.ndarray | None = None
    duals_ub: np.ndarray | None = None
    iterations: int = 0
    phase1_iterations: int = 0
    degenerate_pivots: int = 0
    switched_to_bland: bool = False

    @property
    def ok(self) -> bool:
        return self.status == "optimal"


def _dense(A, n: int) -> np.ndarray:
    if A is None:
        return np.zeros((0, n))
    if sparse.issparse(A):
        return A.toarray().astype(float)
    A = np.asarray(A, dtype=float)
    return A.reshape(-1, n) if A.size else np.zeros((0, n))


def _pivot(T: np.ndarray, r: int, j: int) -> None:
    T[r] /= T[r, j]
    col = T[:, j].copy()
    col[r] = 0.0
    T -= np.outer(col, T[r])
    T[:, j] = 0.0
    T[r, j] = 1.0


class _Run:
    """Pivoting loop shared by both phases."""

    def __init__(self, rule: str, max_iter: int, tol: float):
        self.bland = rule == "bland"
        self.switched = False
        self.max_iter = max_iter
        self.tol = tol
        self.iterations = 0
        self.degenerate = 0

    def iterate(self, T: np.ndarray, basis: np.ndarray, columns: np.ndarray) -> str:
        m = T.shape[0] - 1
        stall = 0
        scale = max(1.0, float(np.abs(T[m, columns]).max(initial=0.0)))
        while True:
            reduced = T[m, columns]
            if self.bland:
                negative = np.flatnonzero(reduced < -self.tol * scale)
                if not len(negative):
                    return "optimal"
                j = int(columns[negative[0]])
            else:
                k = int(reduced.argmin())
                if reduced[k] >= -self.tol * scale:
                    return "optimal"
                j = int(columns[k])
            col = T[:m, j]
            positive = col > self.tol
            if not positive.any():
                return "unbounded"
            ratios = np.full(m, np.inf)
            ratios[positive] = np.maximum(T[:m, -1][positive], 0.0) / col[positive]
            best = ratios.min()
            ties = np.flatnonzero(ratios <= best + 1e-12 * (1 + abs(best)))
            r = int(ties[np.argmin(basis[ties])])
            _pivot(T, r, j)
            basis[r] = j
            self.iterations += 1
            if best <= self.tol:
                self.degenerate += 1
                stall += 1
                if not self.bland and stall > 50:
                    self.bland = self.switched = True
            else:
                stall = 0
            if self.iterations >= self.max_iter:
                return "limit"


def simplex(
    c,
    A_ub=None,
    b_ub=None,
    A_eq=None,
    b_eq=None,
    lb=None,
    ub=None,
    rule: str = "dantzig",
    max_iter: int = 100_000,
    tol: float = 1e-9,
) -> SimplexResult:
    c = np.asarray(c, dtype=float)
    n = len(c)
    A_ub, A_eq = _dense(A_ub, n), _dense(A_eq, n)
    b_ub = np.zeros(0) if b_ub is None else np.asarray(b_ub, dtype=float)
    b_eq = np.zeros(0) if b_eq is None else np.asarray(b_eq, dtype=float)
    lb = np.zeros(n) if lb is None else np.asarray(lb, dtype=float)
    ub = np.full(n, np.inf) if ub is None else np.asarray(ub, dtype=float)
    if (lb > ub + 1e-12).any():
        return SimplexResult("infeasible", None, np.inf)

    # 1. Columns of the shifted, non-negative variables.
    shift = np.zeros(n)
    owner, sign = [], []  # x_j = shift_j + sum over its columns of sign * x'
    bound_rows: list[tuple[int, float]] = []
    for j in range(n):
        lo, hi = lb[j], ub[j]
        if np.isfinite(lo) and np.isfinite(hi) and hi - lo <= 1e-12:
            shift[j] = lo
        elif np.isfinite(lo):
            shift[j] = lo
            owner.append(j)
            sign.append(1.0)
            if np.isfinite(hi):
                bound_rows.append((len(owner) - 1, hi - lo))
        elif np.isfinite(hi):
            shift[j] = hi
            owner.append(j)
            sign.append(-1.0)
        else:
            owner += [j, j]
            sign += [1.0, -1.0]
    owner_arr, sign_arr = np.array(owner, dtype=int), np.array(sign)
    nx = len(owner)
    cost_x = c[owner_arr] * sign_arr if nx else np.zeros(0)
    constant = float(c @ shift)
    m1, m2, m3 = A_ub.shape[0], len(bound_rows), A_eq.shape[0]
    m = m1 + m2 + m3
    N = nx + m1 + m2  # x' columns, then one slack per <= row

    # 2. Standard form A x = b, x >= 0, b >= 0.
    A = np.zeros((m, N))
    b = np.zeros(m)
    if nx:
        A[:m1, :nx] = A_ub[:, owner_arr] * sign_arr
        A[m1 + m2 :, :nx] = A_eq[:, owner_arr] * sign_arr
    b[:m1] = b_ub - A_ub @ shift
    b[m1 + m2 :] = b_eq - A_eq @ shift
    for k, (col, rhs) in enumerate(bound_rows):
        A[m1 + k, col] = 1.0
        b[m1 + k] = rhs
    A[: m1 + m2, nx:] = np.eye(m1 + m2)
    flip = np.where(b < 0, -1.0, 1.0)
    A *= flip[:, None]
    b *= flip

    if m == 0:
        if (cost_x < -tol).any():
            return SimplexResult("unbounded", None, -np.inf)
        x = shift.copy()
        return SimplexResult("optimal", x, constant, np.zeros(0), np.zeros(0))

    # 3. Phase 1: a slack with +1 starts in the basis where it can; artificials elsewhere.
    basis = np.full(m, -1)
    for i in range(m1 + m2):
        if flip[i] > 0:
            basis[i] = nx + i
    art_rows = np.flatnonzero(basis < 0)
    n_art = len(art_rows)
    T = np.zeros((m + 1, N + n_art + 1))
    T[:m, :N] = A
    T[:m, -1] = b
    for k, i in enumerate(art_rows):
        T[i, N + k] = 1.0
        basis[i] = N + k
    run = _Run(rule, max_iter, tol)
    if n_art:
        T[m, N : N + n_art] = 1.0
        for i in art_rows:
            T[m] -= T[i]
        status = run.iterate(T, basis, np.arange(N + n_art))
        if status == "limit":
            return SimplexResult("limit", None, np.inf, iterations=run.iterations)
        if -T[m, -1] > 1e-7 * max(1.0, float(np.abs(b).max())):
            return SimplexResult("infeasible", None, np.inf, iterations=run.iterations, phase1_iterations=run.iterations)
        # Pivot leftover artificials (at zero) out of the basis; a row with nothing to pivot on is redundant.
        keep = np.ones(m, dtype=bool)
        for i in range(m):
            if basis[i] >= N:
                candidates = np.flatnonzero(np.abs(T[i, :N]) > 1e-9)
                if len(candidates):
                    j = int(candidates[np.argmax(np.abs(T[i, candidates]))])
                    _pivot(T, i, j)
                    basis[i] = j
                else:
                    keep[i] = False
        T = np.vstack([T[:m][keep], T[m:]])
        T = np.delete(T, np.arange(N, N + n_art), axis=1)
        basis = basis[keep]
        rows_kept = np.flatnonzero(keep)
        m = len(basis)
    else:
        rows_kept = np.arange(m)
    phase1 = run.iterations

    # 4. Phase 2 from the feasible basis.
    cost = np.zeros(N)
    cost[:nx] = cost_x
    T[m, :] = 0.0
    T[m, :N] = cost
    for i in range(m):
        T[m] -= cost[basis[i]] * T[i]
    status = run.iterate(T, basis, np.arange(N))
    result = SimplexResult(
        status,
        None,
        np.inf if status != "unbounded" else -np.inf,
        iterations=run.iterations,
        phase1_iterations=phase1,
        degenerate_pivots=run.degenerate,
        switched_to_bland=run.switched,
    )
    if status != "optimal":
        return result

    xs = np.zeros(N)
    xs[basis] = T[:m, -1]
    x = shift.copy()
    np.add.at(x, owner_arr, sign_arr * xs[:nx])
    result.x = x
    result.objective = float(cost @ xs) + constant

    # 5. Duals y = c_B B^-1 on the standard-form rows, back to the original rows.
    B = A[rows_kept][:, basis]
    try:
        y = np.linalg.solve(B.T, cost[basis])
    except np.linalg.LinAlgError:
        y = np.linalg.lstsq(B.T, cost[basis], rcond=None)[0]
    full = np.zeros(m1 + m2 + m3)
    full[rows_kept] = y
    full *= flip
    result.duals_ub = full[:m1]
    result.duals_eq = full[m1 + m2 :]
    return result
