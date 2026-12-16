"""Segment tree with lazy propagation: range add, range min and range max.

The greedy keeps each slot's headroom under the import limit here:
headroom_t = limit + solar_t - load_t (kW). Placing a run of P kW over
slots [s, e] is one range add of -P, and "does a run of P kW fit in
[s, e]?" is one range-min query. Both take O(log T) instead of O(T),
because an update stops at the O(log T) nodes that cover the range and
leaves a lazy note for their children instead of visiting every slot.
"""

from __future__ import annotations

import math


class SegmentTree:
    def __init__(self, values):
        values = [float(v) for v in values]
        self.n = len(values)
        if self.n == 0:
            raise ValueError("A segment tree needs at least one value.")
        size = 4 * self.n
        self.lo = [math.inf] * size
        self.hi = [-math.inf] * size
        self.lazy = [0.0] * size
        self._build(1, 0, self.n - 1, values)

    def _build(self, node: int, left: int, right: int, values: list[float]) -> None:
        if left == right:
            self.lo[node] = self.hi[node] = values[left]
            return
        mid = (left + right) // 2
        self._build(2 * node, left, mid, values)
        self._build(2 * node + 1, mid + 1, right, values)
        self._pull(node)

    def _pull(self, node: int) -> None:
        self.lo[node] = min(self.lo[2 * node], self.lo[2 * node + 1])
        self.hi[node] = max(self.hi[2 * node], self.hi[2 * node + 1])

    def _apply(self, node: int, delta: float) -> None:
        self.lo[node] += delta
        self.hi[node] += delta
        self.lazy[node] += delta

    def _push(self, node: int) -> None:
        if self.lazy[node]:
            self._apply(2 * node, self.lazy[node])
            self._apply(2 * node + 1, self.lazy[node])
            self.lazy[node] = 0.0

    def _check(self, first: int, last: int) -> None:
        if not 0 <= first <= last < self.n:
            raise IndexError(f"Range [{first}, {last}] is outside 0..{self.n - 1}.")

    def add(self, first: int, last: int, delta: float) -> None:
        """Add delta to every value in [first, last] (inclusive)."""
        self._check(first, last)
        self._add(1, 0, self.n - 1, first, last, float(delta))

    def _add(self, node: int, left: int, right: int, first: int, last: int, delta: float) -> None:
        if last < left or right < first:
            return
        if first <= left and right <= last:
            self._apply(node, delta)
            return
        self._push(node)
        mid = (left + right) // 2
        self._add(2 * node, left, mid, first, last, delta)
        self._add(2 * node + 1, mid + 1, right, first, last, delta)
        self._pull(node)

    def min(self, first: int, last: int) -> float:
        self._check(first, last)
        return self._query(1, 0, self.n - 1, first, last)[0]

    def max(self, first: int, last: int) -> float:
        self._check(first, last)
        return self._query(1, 0, self.n - 1, first, last)[1]

    def _query(self, node: int, left: int, right: int, first: int, last: int) -> tuple[float, float]:
        if last < left or right < first:
            return math.inf, -math.inf
        if first <= left and right <= last:
            return self.lo[node], self.hi[node]
        self._push(node)
        mid = (left + right) // 2
        a = self._query(2 * node, left, mid, first, last)
        b = self._query(2 * node + 1, mid + 1, right, first, last)
        return min(a[0], b[0]), max(a[1], b[1])

    def get(self, index: int) -> float:
        return self.min(index, index)

    def values(self) -> list[float]:
        return [self.get(i) for i in range(self.n)]


class NaiveRanges:
    """The same operations on a plain list, O(length) each: the baseline in tests and benchmarks."""

    def __init__(self, values):
        self.data = [float(v) for v in values]

    def add(self, first: int, last: int, delta: float) -> None:
        for i in range(first, last + 1):
            self.data[i] += delta

    def min(self, first: int, last: int) -> float:
        return min(self.data[first : last + 1])

    def max(self, first: int, last: int) -> float:
        return max(self.data[first : last + 1])

    def get(self, index: int) -> float:
        return self.data[index]
