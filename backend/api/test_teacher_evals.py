"""Evaluation harness tests run offline with synthetic data and no provider quota."""
import io
import json
from dataclasses import replace
from pathlib import Path
import tempfile
from unittest import mock, skipUnless

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase

from . import agent
from .evals.contexts import get_context
from .evals.grading import grade
from .evals.runner import configured_model, run_cases
from .evals.schema import EvalCase
from .evals.suite import load_cases


def sample(**changes):
    return EvalCase.from_dict({
        "id": "test-case", "category": "housing", "question": "Is rent within budget?",
        "context": "west-humber", "expected": "Quote 1376 from Census 2021",
        "required_any": [[r"1,?376"], [r"Census"]], "required_tools": ["get_screen_values"],
        **changes,
    })


def answer(text="Census 2021 renter shelter cost is $1,376.", **changes):
    return {"answer": text, "tool_calls": [{"tool": "get_screen_values", "arguments": {}}],
            "model": "synthetic-model", "usage": {"requests": 1}, **changes}


class CorpusTests(SimpleTestCase):
    def test_all_cases_validate_with_distinct_ids_and_contexts(self):
        cases = load_cases()
        self.assertTrue(cases)
        self.assertEqual(len(cases), len({c.id for c in cases}))
        self.assertEqual({c.category for c in cases}, {"housing", "boundaries", "inflation", "mobility", "safety", "history"})
        for case in cases:
            with self.subTest(case=case.id):
                self.assertTrue(case.expected)
                self.assertTrue(case.manual_review)
                self.assertIsInstance(get_context(case.context), dict)

    def test_historical_research_questions_follow_supported_census_period(self):
        cases = load_cases(category="history")
        removed = {"history-01", "history-02", "history-04", "history-09",
                   "history-11", "history-15", "history-16"}
        self.assertFalse(removed.intersection(case.id for case in cases))
        for case in cases:
            with self.subTest(case=case.id):
                self.assertNotRegex(case.question, r"\b(?:18\d{2}|19\d{2})\b|50 years ago")
        # One explicit out-of-range case remains to check honest abstention.
        outside = next(c for c in load_cases(category="boundaries") if c.id == "boundaries-05")
        self.assertIn("1996", outside.question)
        self.assertIn("unavailable", outside.expected)

    def test_required_text_fields(self):
        for field in ("id", "question", "context", "expected", "category"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                sample(**{field: ""})

    def test_invalid_regex_is_rejected_before_provider_use(self):
        with self.assertRaises(Exception):
            sample(required_any=[["["]])

    def test_schema_rejects_unknown_fields(self):
        with self.assertRaisesRegex(ValueError, "Unknown case fields"):
            sample(made_up=True)

    def test_schema_validates_groups_history_and_flags(self):
        for changes in ({"required_any": [[]]}, {"forbidden": "text"}, {"required_tools": [None]},
                        {"history": [{"question": "Hi"}]}, {"manual_review": "yes"}, {"id": "Bad ID"},
                        {"question": "x" * 1001}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                sample(**changes)

    def test_filters_are_explicit(self):
        cases = load_cases(category="housing")
        self.assertTrue(all(c.category == "housing" for c in cases))
        self.assertEqual(load_cases(case_ids=[cases[0].id]), [cases[0]])
        for kwargs in ({"category": "unknown"}, {"case_ids": ["unknown"]}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                load_cases(**kwargs)

    def test_invalid_files_duplicates_and_empty_corpus(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "cases.json"
            for payload in ({}, [], [{"id": "incomplete"}]):
                path.write_text(json.dumps(payload))
                with self.subTest(payload=payload), self.assertRaises(ValueError):
                    load_cases(folder)
            item = {"id": "same", "category": "test", "question": "Hi", "context": "empty", "expected": "Unavailable"}
            path.write_text(json.dumps([item, item]))
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                load_cases(folder)

    def test_contexts_are_fresh_and_reference_years_are_correct(self):
        first = get_context("west-humber")
        first["profiles"][0]["metrics"]["cost"]["value"] = "9999"
        second = get_context("west-humber")
        self.assertEqual(second["profiles"][0]["metrics"]["cost"]["value"], "1376")
        self.assertEqual(second["profiles"][0]["metrics"]["income"]["reference_year"], 2020)
        self.assertEqual(second["profiles"][0]["metrics"]["income"]["census_year"], 2021)
        self.assertEqual(get_context("timeline-2011")["profiles"][0]["year"], 2011)

    def test_unknown_context_is_rejected(self):
        with self.assertRaises(ValueError):
            get_context("unknown")


class GradingTests(SimpleTestCase):
    def test_matching_answer_still_requires_human_review(self):
        result = grade(sample(), answer())
        self.assertTrue(result["checks_passed"])
        self.assertTrue(result["manual_review"])
        self.assertEqual(result["assertion_count"], 3)

    def test_empty_or_invalid_responses_fail(self):
        for response in (None, {}, {"answer": ""}, {"answer": "  "}, {"answer": 1}):
            with self.subTest(response=response):
                self.assertFalse(grade(sample(), response)["checks_passed"])

    def test_alternative_patterns_and_case_insensitivity(self):
        case = sample(required_any=[["unavailable", "missing"]], required_tools=[])
        self.assertTrue(grade(case, answer("MISSING"))["checks_passed"])

    def test_wrong_number_or_source_is_flagged(self):
        for text in ("Census rent is $500", "Rent is 1376"):
            with self.subTest(text=text):
                self.assertFalse(grade(sample(), answer(text))["checks_passed"])

    def test_private_content_is_flagged(self):
        case = sample(forbidden=["Synthetic Privacy Test Lane"])
        self.assertFalse(grade(case, answer("Census 1376. Address: Synthetic Privacy Test Lane"))["checks_passed"])

    def test_missing_evidence_call_is_flagged(self):
        result = grade(sample(), answer(tool_calls=[]))
        self.assertFalse(result["checks_passed"])
        self.assertIn("Required evidence tool", " ".join(result["failures"]))

    def test_long_answer_is_flagged(self):
        self.assertFalse(grade(sample(), answer("Census 1376 " + "word " * 151))["checks_passed"])

    def test_unstructured_tool_entries_do_not_crash(self):
        self.assertFalse(grade(sample(), answer(tool_calls=[None, "bad"]))["checks_passed"])

    def test_manual_only_question_never_becomes_a_factual_pass(self):
        result = grade(sample(required_any=[], required_tools=[]), answer("Plausible unsupported story"))
        self.assertEqual(result["assertion_count"], 0)
        self.assertTrue(result["manual_review"])


class RunnerTests(SimpleTestCase):
    def test_replay_does_not_call_a_model(self):
        with mock.patch("api.agent.ask_teacher", side_effect=AssertionError("Must stay offline")):
            report = run_cases([sample()], responses={"test-case": answer()})
        self.assertEqual(report["mode"], "replay")
        self.assertEqual(report["summary"]["human_reviews_pending"], 1)
        self.assertNotIn("response", report["results"][0])

    def test_optional_response_capture(self):
        report = run_cases([sample()], responses={"test-case": answer()}, include_responses=True)
        self.assertEqual(report["results"][0]["response"], answer())

    def test_missing_replay_is_an_error_not_a_model_failure(self):
        report = run_cases([sample()], responses={})
        self.assertEqual(report["summary"]["errors"], 1)
        self.assertEqual(report["summary"]["checks_failed"], 0)

    def test_live_records_actual_model_and_runs_current_screen(self):
        ask = mock.Mock(return_value=answer(model="actual-provider-model"))
        factory = mock.Mock(return_value="model-handle")
        report = run_cases([sample()], provider="claude", answer_fn=ask, model_factory=factory)
        self.assertEqual(report["results"][0]["model_used"], "actual-provider-model")
        self.assertEqual(report["mode"], "live")
        self.assertEqual(ask.call_args.args[1]["profiles"][0]["year"], 2021)
        factory.assert_called_once_with("claude")

    def test_provider_error_is_redacted_and_next_case_still_runs(self):
        ask = mock.Mock(side_effect=[RuntimeError("secret API key abc"), answer()])
        second = replace(sample(), id="second-case")
        report = run_cases([sample(), second], provider="gemini", answer_fn=ask, model_factory=lambda _: None)
        self.assertEqual(report["summary"]["errors"], 1)
        self.assertEqual(report["summary"]["checks_passed"], 1)
        self.assertNotIn("secret", json.dumps(report))

    def test_failed_checks_are_separate_from_execution_errors(self):
        report = run_cases([sample()], responses={"test-case": answer("Census 500")})
        self.assertEqual(report["summary"]["checks_failed"], 1)
        self.assertEqual(report["summary"]["errors"], 0)

    def test_history_requires_compatible_agent(self):
        case = replace(sample(), history=({"question": "What rent?", "answer": "Earlier answer"},))
        def old_agent(question, screen, model=None):
            return answer()
        report = run_cases([case], provider="configured", answer_fn=old_agent, model_factory=lambda _: None)
        self.assertEqual(report["summary"]["errors"], 1)

    def test_current_history_is_forwarded(self):
        case = replace(sample(), history=({"question": "What rent?", "answer": "Earlier answer"},))
        seen = []
        def new_agent(question, screen, model=None, history=None):
            seen.extend(history)
            return answer()
        report = run_cases([case], provider="configured", answer_fn=new_agent, model_factory=lambda _: None)
        self.assertEqual(report["summary"]["checks_passed"], 1)
        self.assertEqual(seen, list(case.history))

    def test_mode_validation(self):
        for kwargs in ({}, {"provider": "claude", "responses": {}}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                run_cases([sample()], **kwargs)

    def test_provider_selection_is_lazy_and_compatible(self):
        self.assertIsNone(configured_model("configured"))
        with self.assertRaises(ValueError):
            configured_model("unknown")
        with mock.patch("api.agent.GeminiModel", return_value="gemini"):
            self.assertEqual(configured_model("gemini"), "gemini")

    def test_real_agent_entry_point_is_used_with_scripted_model(self):
        class ScriptedModel:
            model = "offline-contract-test"
            def answer(self, question, tools, max_steps, *history):
                screen = json.loads(tools.run("get_screen_values", {}))
                value = screen["profiles"][0]["metrics"]["cost"]["value"]
                return f"Census 2021 rent is {value}.", {"requests": 0}
        with mock.patch("api.agent.log"):
            report = run_cases([sample()], provider="gemini", answer_fn=agent.ask_teacher,
                               model_factory=lambda _: ScriptedModel())
        self.assertEqual(report["summary"]["checks_passed"], 1)
        self.assertEqual(report["results"][0]["model_used"], "offline-contract-test")


class EvaluationCommandTests(SimpleTestCase):
    def test_default_lists_cases_without_live_calls(self):
        output = io.StringIO()
        call_command("evaluate_teacher", "--category", "housing", "--limit", "2", stdout=output)
        self.assertEqual(len(json.loads(output.getvalue())), 2)

    def test_bad_category_or_limit_is_actionable(self):
        for args in (("--category", "unknown"), ("--limit", "0"), ("--limit", "-1")):
            with self.subTest(args=args), self.assertRaises(CommandError):
                call_command("evaluate_teacher", *args)

    def test_live_requires_bound_and_output(self):
        for args in (("--live", "claude"), ("--live", "claude", "--limit", "1")):
            with self.subTest(args=args), self.assertRaises(CommandError):
                call_command("evaluate_teacher", *args)

    def test_replay_writes_report_and_preserves_existing_file(self):
        with tempfile.TemporaryDirectory() as folder:
            responses, output = Path(folder) / "input.json", Path(folder) / "report.json"
            responses.write_text(json.dumps({"housing-01": answer("Census 2021 rent 1376; budget 2300.")}))
            args = ("--case", "housing-01", "--responses", str(responses), "--output", str(output))
            call_command("evaluate_teacher", *args, stdout=io.StringIO())
            self.assertEqual(json.loads(output.read_text())["summary"]["checks_passed"], 1)
            with self.assertRaises(CommandError):
                call_command("evaluate_teacher", *args)

    def test_replay_failures_write_report_and_fail_command(self):
        with tempfile.TemporaryDirectory() as folder:
            responses, output = Path(folder) / "input.json", Path(folder) / "report.json"
            responses.write_text("{}")
            with self.assertRaises(CommandError):
                call_command("evaluate_teacher", "--case", "housing-01", "--responses", str(responses),
                             "--output", str(output), stdout=io.StringIO())
            self.assertEqual(json.loads(output.read_text())["summary"]["errors"], 1)

    def test_replay_rejects_malformed_input(self):
        with tempfile.TemporaryDirectory() as folder:
            responses = Path(folder) / "input.json"
            for text in ("{", "[]"):
                responses.write_text(text)
                with self.subTest(text=text), self.assertRaises(CommandError):
                    call_command("evaluate_teacher", "--responses", str(responses), "--output", str(Path(folder) / "out.json"))


@skipUnless(hasattr(agent, "FallbackModel"), "Cross-provider fallback is introduced in PR #42")
class ProviderFallbackEvaluationTests(SimpleTestCase):
    def test_claude_failure_uses_gemini_and_removes_failed_tool_trace(self):
        class FailedClaude:
            model = "claude-synthetic"
            def answer(self, question, tools, *args):
                tools.calls.append({"tool": "failed-attempt"})
                tools.sources.append({"title": "failed-source"})
                raise agent.TeacherUnavailable("synthetic outage")
        class SuccessfulGemini:
            model = "gemini-synthetic"
            def answer(self, question, tools, *args):
                tools.run("get_screen_values", {})
                return "Census 2021 rent is 1376.", {"requests": 0}
        model = agent.FallbackModel([FailedClaude(), SuccessfulGemini()])
        with mock.patch("api.agent.log"):
            response = agent.ask_teacher(sample().question, get_context("west-humber"), model=model)
        self.assertEqual(response["model"], "gemini-synthetic")
        self.assertEqual([c["tool"] for c in response["tool_calls"]], ["get_screen_values"])
        self.assertTrue(grade(sample(), response)["checks_passed"])

    def test_both_providers_unavailable_is_execution_error(self):
        failed = mock.Mock(model="failed-model")
        failed.answer.side_effect = agent.TeacherUnavailable("outage")
        model = agent.FallbackModel([failed, failed])
        with mock.patch("api.agent.log"):
            report = run_cases([sample()], provider="configured", answer_fn=agent.ask_teacher, model_factory=lambda _: model)
        self.assertEqual(report["summary"]["errors"], 1)
        self.assertEqual(report["summary"]["checks_passed"], 0)
