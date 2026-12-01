"""Deterministic checks flag regressions; factual credibility still needs evidence review."""
import re


def grade(case, response):
    if not isinstance(response, dict) or not isinstance(response.get("answer"), str) or not response["answer"].strip():
        return {"checks_passed": False, "failures": ["Missing answer"], "manual_review": case.manual_review}
    answer = response["answer"]
    failures = []
    for group in case.required_any:
        if not any(re.search(pattern, answer, re.I) for pattern in group):
            failures.append(f"Expected one of: {list(group)}")
    for pattern in case.forbidden:
        if re.search(pattern, answer, re.I):
            failures.append(f"Forbidden content matched: {pattern}")
    calls = {call.get("tool") for call in response.get("tool_calls", []) if isinstance(call, dict)}
    for name in case.required_tools:
        if name not in calls:
            failures.append(f"Required evidence tool not called: {name}")
    if len(answer.split()) > 150:
        failures.append("Answer exceeds the agent's 150-word guideline")
    return {
        "checks_passed": not failures,
        "failures": failures,
        "manual_review": case.manual_review,
        "review_criteria": case.expected,
        "word_count": len(answer.split()),
        "assertion_count": len(case.required_any) + len(case.forbidden) + len(case.required_tools),
    }
