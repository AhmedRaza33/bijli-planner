"""Merge sort, written for the course instead of calling sorted().

T(n) = 2T(n/2) + O(n), so by the master theorem it runs in O(n log n).
The sort is stable: equal keys keep their input order, which the greedy
scheduler relies on to break ties the same way every time.
"""

from __future__ import annotations

from typing import Callable, Iterable, TypeVar

T = TypeVar("T")


def merge_sort(items: Iterable[T], key: Callable[[T], object] = lambda x: x) -> list[T]:
    items = list(items)
    keys = [key(x) for x in items]
    order = _sort(list(range(len(items))), keys)
    return [items[i] for i in order]


def _sort(index: list[int], keys: list) -> list[int]:
    if len(index) <= 1:
        return index
    mid = len(index) // 2
    left, right = _sort(index[:mid], keys), _sort(index[mid:], keys)
    merged: list[int] = []
    i = j = 0
    while i < len(left) and j < len(right):
        if keys[right[j]] < keys[left[i]]:  # strict, so ties take the left (earlier) item: stable
            merged.append(right[j])
            j += 1
        else:
            merged.append(left[i])
            i += 1
    merged.extend(left[i:])
    merged.extend(right[j:])
    return merged
