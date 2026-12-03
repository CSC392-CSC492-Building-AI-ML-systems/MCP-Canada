"""Load the checked-in corpus in stable order with explicit topic/case filters."""
import json
from pathlib import Path

from .contexts import get_context
from .schema import EvalCase

CASE_DIR = Path(__file__).parent / "cases"


def load_cases(directory=CASE_DIR, *, category=None, case_ids=None):
    cases, seen = [], set()
    for path in sorted(Path(directory).glob("*.json")):
        items = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(items, list):
            raise ValueError(f"{path.name} must contain a JSON list")
        for item in items:
            case = EvalCase.from_dict(item)
            if case.id in seen:
                raise ValueError(f"Duplicate case id: {case.id}")
            seen.add(case.id)
            get_context(case.context)
            cases.append(case)
    if not cases:
        raise ValueError("Evaluation suite is empty")
    if category and category not in {c.category for c in cases}:
        raise ValueError(f"Unknown category: {category}")
    wanted = set(case_ids or [])
    if wanted - seen:
        raise ValueError(f"Unknown case ids: {sorted(wanted - seen)}")
    return [c for c in cases if (not category or c.category == category) and (not wanted or c.id in wanted)]
