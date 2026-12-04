"""Deterministic checks flag regressions; factual credibility still needs evidence review."""
import re

QUOTED = re.compile(r'"([^"]+)"|“([^”]+)”')


def _plain(text):
    """Lowercase, straight quotes and apostrophes, single spaces: so a quote matches its source."""
    text = text.replace('\\"', '"').replace("\\n", " ")
    for curly, straight in (("“", '"'), ("”", '"'), ("‘", "'"), ("’", "'"), ("—", "-"), ("–", "-")):
        text = text.replace(curly, straight)
    return re.sub(r"\s+", " ", text).strip().casefold()


def unsourced_quotes(answer, tool_results):
    """Quoted passages (four words or more) that no tool result contains word for word."""
    sources = _plain(" ".join(tool_results))
    missing = []
    for match in QUOTED.finditer(answer):
        quote = match.group(1) or match.group(2)
        for piece in re.split(r"\.\.\.|…", quote):
            piece = _plain(piece).strip(" .,;:")
            if len(piece.split()) >= 4 and piece not in sources:
                missing.append(piece)
    return missing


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
    if case.quotes_in_sources:
        results = response.get("tool_results")
        if not isinstance(results, list):
            failures.append("No tool results saved to check quotes against")
        else:
            for quote in unsourced_quotes(answer, [str(r) for r in results]):
                failures.append(f"Quote not found in any tool result: {quote[:80]}")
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
