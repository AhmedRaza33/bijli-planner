"""String matching for the app: KMP, edit distance, appliance search and the SRO row finder.

KMP finds every occurrence of a pattern in O(n + m): the prefix function
tells it how far the pattern can shift after a mismatch without rereading
text. The naive scan is O(n m) in the worst case and counts comparisons so
the two can be compared. Edit distance (Levenshtein) is the classic DP:

    d(i, j) = min( d(i-1, j) + 1,  d(i, j-1) + 1,  d(i-1, j-1) + [a_i != b_j] )

in O(m n) time and O(min(m, n)) space, which makes appliance search
tolerant of typos ("refigerator", "geezer"). The SRO row finder uses KMP to
locate tariff labels in text copied from a NEPRA notification, so an admin
can check each rate against its line in the source.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


def prefix_function(pattern: str) -> list[int]:
    """pi[i] = length of the longest proper prefix of pattern[: i + 1] that is also its suffix."""
    pi = [0] * len(pattern)
    k = 0
    for i in range(1, len(pattern)):
        while k > 0 and pattern[i] != pattern[k]:
            k = pi[k - 1]
        if pattern[i] == pattern[k]:
            k += 1
        pi[i] = k
    return pi


@dataclass
class SearchResult:
    positions: list[int]
    comparisons: int


def kmp_search(text: str, pattern: str) -> SearchResult:
    """Every start index of pattern in text, overlapping ones included, in O(n + m)."""
    if not pattern:
        return SearchResult(list(range(len(text) + 1)), 0)
    pi = prefix_function(pattern)
    positions, k, comparisons = [], 0, 0
    for i, ch in enumerate(text):
        while k > 0 and ch != pattern[k]:
            comparisons += 1
            k = pi[k - 1]
        comparisons += 1
        if ch == pattern[k]:
            k += 1
        if k == len(pattern):
            positions.append(i - k + 1)
            k = pi[k - 1]
    return SearchResult(positions, comparisons)


def naive_search(text: str, pattern: str) -> SearchResult:
    """Try every shift and compare left to right: O(n m) in the worst case."""
    n, m = len(text), len(pattern)
    positions, comparisons = [], 0
    for s in range(n - m + 1):
        j = 0
        while j < m:
            comparisons += 1
            if text[s + j] != pattern[j]:
                break
            j += 1
        if j == m:
            positions.append(s)
    return SearchResult(positions, comparisons)


def edit_distance(a: str, b: str) -> int:
    """Fewest single-character inserts, deletes and substitutions turning a into b."""
    if len(a) < len(b):
        a, b = b, a  # keep the row as short as the shorter string
    previous = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        current = [i] + [0] * len(b)
        for j, cb in enumerate(b, start=1):
            current[j] = min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ca != cb))
        previous = current
    return previous[-1]


def normalize(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


@dataclass
class Match:
    type_id: str
    name: str
    score: float  # 0 is a perfect match; lower is better
    matched: str  # the name or alias that matched
    how: str  # "exact", "contains" or "typo"


def search_appliances(query: str, limit: int = 5, max_typos: float = 0.34) -> list[Match]:
    """Library appliances matching what someone typed, best first.

    Each name and alias is compared word by word: a word the query contains
    (found with KMP) scores 0, otherwise the edit distance divided by the
    word's length, kept if at most max_typos (about one typo in three letters).
    """
    from .models.appliances import appliance_library

    q = normalize(query)
    if not q:
        return []
    words = q.split()
    results: list[Match] = []
    for t in appliance_library().values():
        best: tuple[float, str, str] | None = None
        for candidate in (t.name, *t.aliases):
            c = normalize(candidate)
            if c == q:
                score, how = 0.0, "exact"
            elif kmp_search(c, q).positions:
                score, how = 0.1, "contains"
            else:
                tokens = c.split()
                total = 0.0
                for w in words:
                    if any(kmp_search(tok, w).positions for tok in tokens if len(w) >= 3):
                        continue
                    total += min(edit_distance(w, tok) / max(len(w), len(tok)) for tok in tokens)
                score, how = 0.2 + total / len(words), "typo"
                if total / len(words) > max_typos:
                    continue
            if best is None or score < best[0]:
                best = (score, candidate, how)
        if best is not None:
            results.append(Match(t.id, t.name, round(best[0], 4), best[1], best[2]))
    results.sort(key=lambda m: (m.score, m.name))
    return results[:limit]


@dataclass
class TariffRow:
    label: str
    line_no: int  # 1-based
    line: str
    numbers: list[float]


DEFAULT_LABELS = (
    "Up to 50 Units",
    "51-100 Units",
    "For peak load requirement less than 5 kW",
    "001-100 Units",
    "101-200 Units",
    "201-300 Units",
    "301-400 Units",
    "401-500 Units",
    "501-600 Units",
    "601-700 Units",
    "Above 700 Units",
    "Time Of Use (TOU) - Peak",
    "Time Of Use (TOU) - Off-Peak",
    "Pre-Paid",
)
NUMBER = re.compile(r"(?<![\w.])\d{1,3}(?:,\d{3})*(?:\.\d+)?(?![\w.])")


def find_tariff_rows(text: str, labels: tuple[str, ...] = DEFAULT_LABELS) -> list[TariffRow]:
    """Lines of an SRO's text that carry each label, with the numbers on them, in document order.

    Matching ignores case and runs of spaces, so text copied from a PDF still
    matches. Every occurrence is returned: a label often appears once for
    protected and once for unprotected consumers.
    """
    lines = text.splitlines()
    clean = [re.sub(r"\s+", " ", line).strip().lower() for line in lines]
    rows: list[TariffRow] = []
    for label in labels:
        pattern = re.sub(r"\s+", " ", label).strip().lower()
        for no, line in enumerate(clean, start=1):
            hits = kmp_search(line, pattern).positions
            if hits:
                after = line[hits[0] + len(pattern) :]
                rows.append(TariffRow(label, no, lines[no - 1].strip(), [float(n.replace(",", "")) for n in NUMBER.findall(after)]))
    rows.sort(key=lambda r: r.line_no)
    return rows
