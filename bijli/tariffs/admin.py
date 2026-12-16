"""Admin workflow for tariff data: draft, validate, verify by a second person, publish.

A wrong rate would make every bill wrong, so no single person can put one
live. Each draft is a JSON file with its history:

  draft ──validate──▶ validated ──verify (another admin)──▶ verified ──publish──▶ published
    ▲                     │
    └──────edit───────────┘   (any edit sends it back to draft)

Publishing copies the version into the local tariff folder, where the
repository picks it up beside the packaged ones. The SRO cross-check uses
KMP (bijli.text) to show, for each rate, the line of the notification it
appears on, so the verifier checks numbers against the source, not memory.
"""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from ..text import find_tariff_rows
from . import repository
from .repository import _parse_tariff, validate_tariff

ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,40}$")
REQUIRED = ("id", "name", "source_ref", "source_url", "notified_on", "effective_from", "slab_classes", "tou", "prepaid", "minimum_charge", "protected_rule")


class WorkflowError(Exception):
    """A step that isn't allowed from the draft's current state, or by this person."""


@dataclass
class Event:
    at: str
    by: str
    action: str
    note: str = ""


@dataclass
class Draft:
    tariff: dict
    status: str = "draft"  # draft, validated, verified, published
    created_by: str = ""
    verified_by: str | None = None
    problems: list[str] = field(default_factory=list)
    history: list[Event] = field(default_factory=list)

    @property
    def id(self) -> str:
        return self.tariff["id"]

    def to_json(self) -> dict:
        return {
            "tariff": self.tariff,
            "status": self.status,
            "created_by": self.created_by,
            "verified_by": self.verified_by,
            "problems": self.problems,
            "history": [e.__dict__ for e in self.history],
        }

    @classmethod
    def from_json(cls, raw: dict) -> Draft:
        return cls(
            tariff=raw["tariff"],
            status=raw["status"],
            created_by=raw.get("created_by", ""),
            verified_by=raw.get("verified_by"),
            problems=list(raw.get("problems", [])),
            history=[Event(**e) for e in raw.get("history", [])],
        )


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def check(raw: dict) -> list[str]:
    """Everything a version must pass before anyone can verify it."""
    problems = [f"Missing field: {key}." for key in REQUIRED if key not in raw]
    if problems:
        return problems
    if not ID_PATTERN.match(str(raw["id"])):
        problems.append("The id must be 3-41 letters, digits, dots, dashes or underscores.")
    if not str(raw["source_ref"]).strip():
        problems.append("Name the source document (the SRO number).")
    if not str(raw["source_url"]).startswith(("https://", "http://")):
        problems.append("Link the source document (an http or https address).")
    try:
        version = _parse_tariff({**raw, "status": "draft"})
    except (KeyError, TypeError, ValueError) as error:
        return problems + [f"Can't read the tariff: {error}."]
    problems += validate_tariff(version)
    if version.notified_on and version.effective_from and version.effective_from < version.notified_on.replace(year=version.notified_on.year - 1):
        problems.append("The effective date is more than a year before the notification: check it.")
    return problems


def diff(old: dict, new: dict, path: str = "") -> list[tuple[str, object, object]]:
    """Every value that differs between two versions, as (path, old, new)."""
    out: list[tuple[str, object, object]] = []
    if isinstance(old, dict) and isinstance(new, dict):
        for key in sorted(set(old) | set(new), key=str):
            out += diff(old.get(key), new.get(key), f"{path}.{key}" if path else str(key))
    elif isinstance(old, list) and isinstance(new, list) and len(old) == len(new):
        for i, (a, b) in enumerate(zip(old, new)):
            out += diff(a, b, f"{path}[{i}]")
    elif old != new:
        out.append((path, old, new))
    return out


def rates(raw: dict) -> list[tuple[str, float]]:
    """Every rate in a version, with where it sits: what a verifier checks against the SRO."""
    out = []
    for name, cls in raw.get("slab_classes", {}).items():
        for i, slab in enumerate(cls.get("slabs", [])):
            limit = "above" if slab.get("max_units") is None else f"up to {slab['max_units']:g} units"
            out.append((f"{name} slab {i + 1} ({limit}) rate", float(slab["rate"])))
            if slab.get("fixed_per_kw"):
                out.append((f"{name} slab {i + 1} fixed charge per kW", float(slab["fixed_per_kw"])))
    tou = raw.get("tou", {})
    for key in ("peak_rate", "offpeak_rate", "fixed_per_kw"):
        if key in tou:
            out.append((f"TOU {key.replace('_', ' ')}", float(tou[key])))
    if "rate" in raw.get("prepaid", {}):
        out.append(("prepaid rate", float(raw["prepaid"]["rate"])))
    return out


def cross_check(raw: dict, sro_text: str) -> list[dict]:
    """For each rate, the SRO lines (found with KMP) that carry the same number, if any."""
    rows = find_tariff_rows(sro_text)
    lines = sro_text.splitlines()
    out = []
    for label, value in rates(raw):
        found = [r.line_no for r in rows if any(abs(n - value) < 1e-9 for n in r.numbers)]
        if not found:  # fall back to any line with the number, so an unusual label still gets checked
            text = f"{value:.2f}"
            found = [i for i, line in enumerate(lines, start=1) if text in line]
        out.append({"field": label, "value": value, "lines": found, "found": bool(found)})
    return out


class TariffWorkflow:
    """Drafts on disk, one JSON file each, under <local data>/tariffs/drafts."""

    def __init__(self, root: Path | None = None):
        self.root = Path(root) if root else repository.local_dir() / "tariffs"
        self.drafts = self.root / "drafts"
        self.published = self.root / "published"
        self.drafts.mkdir(parents=True, exist_ok=True)
        self.published.mkdir(parents=True, exist_ok=True)

    # --- storage
    def _path(self, version_id: str) -> Path:
        if not ID_PATTERN.match(version_id):
            raise WorkflowError("Not a valid tariff id.")
        return self.drafts / f"{version_id}.json"

    def get(self, version_id: str) -> Draft:
        path = self._path(version_id)
        if not path.exists():
            raise WorkflowError(f"No draft {version_id}.")
        return Draft.from_json(json.loads(path.read_text(encoding="utf-8")))

    def list(self) -> list[Draft]:
        return [Draft.from_json(json.loads(p.read_text(encoding="utf-8"))) for p in sorted(self.drafts.glob("*.json"))]

    def _save(self, draft: Draft) -> Draft:
        self._path(draft.id).write_text(json.dumps(draft.to_json(), indent=2, ensure_ascii=False), encoding="utf-8")
        return draft

    # --- steps
    def create(self, tariff: dict, by: str, base_id: str | None = None) -> Draft:
        """A new draft, from scratch or copied from a version on file (the usual case: a new SRO changes some rates)."""
        _need_person(by)
        raw = copy.deepcopy(repository.raw_tariff(base_id)) if base_id else {}
        raw.update(copy.deepcopy(tariff))
        raw["status"] = "draft"
        raw.pop("verified_note", None)
        if "id" not in raw or not ID_PATTERN.match(str(raw["id"])):
            raise WorkflowError("Give the new version an id such as CY2027-SRO123.")
        if self._path(raw["id"]).exists() or any(v.id == raw["id"] for v in repository.tariff_versions()):
            raise WorkflowError(f"A version {raw['id']} already exists.")
        note = f"copied from {base_id}" if base_id else ""
        return self._save(Draft(raw, "draft", by, None, [], [Event(_now(), by, "created", note)]))

    def edit(self, version_id: str, tariff: dict, by: str) -> Draft:
        _need_person(by)
        draft = self.get(version_id)
        if draft.status == "published":
            raise WorkflowError("A published version can't change; draft a new version instead.")
        if tariff.get("id", version_id) != version_id:
            raise WorkflowError("The id can't change; create a new draft instead.")
        changes = diff(draft.tariff, {**tariff, "status": "draft"})
        draft.tariff = {**tariff, "id": version_id, "status": "draft"}
        draft.status, draft.verified_by, draft.problems = "draft", None, []
        draft.history.append(Event(_now(), by, "edited", f"{len(changes)} values changed"))
        return self._save(draft)

    def validate(self, version_id: str, by: str) -> Draft:
        _need_person(by)
        draft = self.get(version_id)
        if draft.status not in ("draft", "validated"):
            raise WorkflowError(f"Only a draft can be validated; this one is {draft.status}.")
        draft.problems = check(draft.tariff)
        draft.status = "draft" if draft.problems else "validated"
        draft.history.append(Event(_now(), by, "validated" if not draft.problems else "failed validation", "; ".join(draft.problems)))
        return self._save(draft)

    def verify(self, version_id: str, by: str, checked_against_source: bool) -> Draft:
        """A second admin confirms every rate against the source document."""
        _need_person(by)
        draft = self.get(version_id)
        if draft.status != "validated":
            raise WorkflowError("Validate the draft first.")
        if by.strip().lower() == draft.created_by.strip().lower() or any(
            e.by.strip().lower() == by.strip().lower() for e in draft.history if e.action == "edited"
        ):
            raise WorkflowError("A different person must verify: whoever created or edited a draft can't verify it.")
        if not checked_against_source:
            raise WorkflowError("Confirm that you checked every rate against the source document.")
        draft.status, draft.verified_by = "verified", by
        draft.history.append(Event(_now(), by, "verified", f"checked against {draft.tariff.get('source_ref', 'the source')}"))
        return self._save(draft)

    def publish(self, version_id: str, by: str) -> Draft:
        _need_person(by)
        draft = self.get(version_id)
        if draft.status != "verified":
            raise WorkflowError("Only a verified draft can be published.")
        problems = check(draft.tariff)
        if problems:
            raise WorkflowError("It no longer passes validation: " + "; ".join(problems))
        live = {**draft.tariff, "status": "verified", "verified_note": f"Verified by {draft.verified_by}; published by {by} on {_now()[:10]}."}
        (self.published / f"tariff_{version_id.lower().replace('.', '_')}.json").write_text(
            json.dumps(live, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        draft.status = "published"
        draft.history.append(Event(_now(), by, "published"))
        self._save(draft)
        repository.refresh()
        return draft


def _need_person(by: str) -> None:
    if not by or not by.strip():
        raise WorkflowError("Say who is making the change.")
