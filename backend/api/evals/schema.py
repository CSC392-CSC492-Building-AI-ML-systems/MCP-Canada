"""Validate evaluation inputs before making any provider request."""
from dataclasses import dataclass
import re


@dataclass(frozen=True)
class EvalCase:
    id: str
    category: str
    question: str
    context: str
    expected: str
    required_any: tuple[tuple[str, ...], ...] = ()
    forbidden: tuple[str, ...] = ()
    required_tools: tuple[str, ...] = ()
    history: tuple[dict, ...] = ()
    manual_review: bool = True
    quotes_in_sources: bool = False

    @classmethod
    def from_dict(cls, item):
        if not isinstance(item, dict):
            raise ValueError("Each case must be an object")
        allowed = set(cls.__dataclass_fields__)
        if set(item) - allowed:
            raise ValueError(f"Unknown case fields: {sorted(set(item) - allowed)}")
        for key in ("id", "category", "question", "context", "expected"):
            if not isinstance(item.get(key), str) or not item[key].strip():
                raise ValueError(f"{key} must be nonempty text")
        if not re.fullmatch(r"[a-z0-9-]+", item["id"]):
            raise ValueError("Case id must contain lowercase letters, digits and hyphens")
        if len(item["question"]) > 1000:
            raise ValueError("Question exceeds the agent's 1000-character input")
        groups = item.get("required_any", [])
        if not isinstance(groups, list) or any(
            not isinstance(group, list) or not group or any(not isinstance(p, str) or not p for p in group)
            for group in groups
        ):
            raise ValueError("required_any must be a list of nonempty regex groups")
        for key in ("forbidden", "required_tools"):
            values = item.get(key, [])
            if not isinstance(values, list) or any(not isinstance(v, str) or not v for v in values):
                raise ValueError(f"{key} must be a list of strings")
        for pattern in [p for group in groups for p in group] + item.get("forbidden", []):
            re.compile(pattern)
        history = item.get("history", [])
        if not isinstance(history, list) or any(
            not isinstance(turn, dict) or any(not isinstance(turn.get(k), str) for k in ("question", "answer"))
            for turn in history
        ):
            raise ValueError("history must contain question/answer text")
        for key in ("manual_review", "quotes_in_sources"):
            if not isinstance(item.get(key, key == "manual_review"), bool):
                raise ValueError(f"{key} must be boolean")
        return cls(**{
            **item, "required_any": tuple(tuple(g) for g in groups),
            "forbidden": tuple(item.get("forbidden", [])),
            "required_tools": tuple(item.get("required_tools", [])),
            "history": tuple(history),
        })
