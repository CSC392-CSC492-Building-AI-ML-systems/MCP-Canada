"""Run replay or live evaluations against the application's actual agent entry point."""
from datetime import datetime, timezone
import inspect
import time

from .contexts import get_context
from .grading import grade


def configured_model(provider):
    from api import agent
    if provider == "configured":
        return None
    if provider == "gemini":
        return agent.GeminiModel()
    if provider == "claude":
        if not hasattr(agent, "ClaudeModel"):
            raise RuntimeError("Claude evaluation requires the agent changes in PR #42")
        return agent.ClaudeModel()
    raise ValueError(f"Unknown provider: {provider}")


def run_cases(cases, *, provider="replay", responses=None, answer_fn=None, model_factory=None,
              include_responses=False):
    """Replay makes zero agent calls. Live errors are recorded separately from failed checks."""
    if provider != "replay" and responses is not None:
        raise ValueError("Replay responses cannot be mixed with live evaluation")
    if provider == "replay" and responses is None:
        raise ValueError("Replay mode requires recorded responses")
    if provider != "replay" and answer_fn is None:
        from api.agent import ask_teacher
        answer_fn = ask_teacher
    results = []
    for case in cases:
        start = time.perf_counter()
        row = {"id": case.id, "category": case.category, "provider_requested": provider,
               "question": case.question, "context": case.context}
        try:
            if provider == "replay":
                if case.id not in responses:
                    raise ValueError("No recorded response for this case")
                response = responses[case.id]
            else:
                model = (model_factory or configured_model)(provider)
                kwargs = {"model": model}
                if case.history:
                    if "history" not in inspect.signature(answer_fn).parameters:
                        raise RuntimeError("Conversation evaluation requires shared-chat PR #41")
                    kwargs["history"] = list(case.history)
                response = answer_fn(case.question, get_context(case.context), **kwargs)
            checks = grade(case, response)
            row.update(checks)
            row["status"] = "checks_passed" if checks["checks_passed"] else "checks_failed"
            row["model_used"] = response.get("model") if isinstance(response, dict) else None
            row["usage"] = response.get("usage") if isinstance(response, dict) else None
            if include_responses:
                row["response"] = response
        except Exception as error:
            # Provider text may contain keys or private tool arguments. Save only its type.
            row.update(status="error", error_type=type(error).__name__, manual_review=case.manual_review)
        row["elapsed_ms"] = round((time.perf_counter() - start) * 1000, 1)
        results.append(row)
    return {
        "schema_version": 1, "mode": "replay" if provider == "replay" else "live",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": {
            "total": len(results),
            "checks_passed": sum(r["status"] == "checks_passed" for r in results),
            "checks_failed": sum(r["status"] == "checks_failed" for r in results),
            "errors": sum(r["status"] == "error" for r in results),
            "human_reviews_pending": sum(r["manual_review"] for r in results),
        },
        "results": results,
    }
