"""List evaluation cases, replay captured answers, or explicitly call a live provider."""
import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from api.evals.runner import run_cases
from api.evals.suite import load_cases


class Command(BaseCommand):
    help = __doc__

    def add_arguments(self, parser):
        parser.add_argument("--list", action="store_true")
        parser.add_argument("--category")
        parser.add_argument("--case", action="append", dest="case_ids")
        mode = parser.add_mutually_exclusive_group()
        mode.add_argument("--live", choices=["configured", "claude", "gemini"])
        mode.add_argument("--responses", type=Path, help="Replay JSON object keyed by case id")
        parser.add_argument("--limit", type=int, help="Maximum cases; required for live calls")
        parser.add_argument("--repeat", type=int, default=1,
                            help="Ask each question N times; it passes only if all N answers pass (live only)")
        parser.add_argument("--output", type=Path)
        parser.add_argument("--include-responses", action="store_true", help="Save full answers/traces locally; review for private data before sharing")

    def handle(self, *args, **options):
        try:
            cases = load_cases(category=options["category"], case_ids=options["case_ids"])
        except (ValueError, OSError) as error:
            raise CommandError(str(error)) from error
        limit = options["limit"]
        if limit is not None:
            if limit < 1:
                raise CommandError("--limit must be positive")
            cases = cases[:limit]
        if options["list"] or not (options["live"] or options["responses"]):
            self.stdout.write(json.dumps([{"id": c.id, "category": c.category, "question": c.question,
                                          "expected": c.expected, "manual_review": c.manual_review}
                                         for c in cases], indent=2, ensure_ascii=False))
            return
        if options["repeat"] < 1:
            raise CommandError("--repeat must be at least 1")
        if options["repeat"] > 1 and not options["live"]:
            raise CommandError("--repeat needs --live; replay gives the same answer every time")
        if options["live"] and limit is None:
            raise CommandError("Set --limit explicitly for live calls to bound provider usage")
        if not options["output"]:
            raise CommandError("--output is required for evaluation reports")
        if options["output"].exists():
            raise CommandError("Output already exists; choose a new report path")
        responses = None
        if options["responses"]:
            try:
                responses = json.loads(options["responses"].read_text(encoding="utf-8"))
                if not isinstance(responses, dict):
                    raise ValueError("Replay responses must be a JSON object keyed by case id")
            except (ValueError, OSError) as error:
                raise CommandError(str(error)) from error
        report = run_cases(cases, provider=options["live"] or "replay", responses=responses,
                           include_responses=options["include_responses"], repeat=options["repeat"])
        options["output"].parent.mkdir(parents=True, exist_ok=True)
        with options["output"].open("x", encoding="utf-8") as out:
            json.dump(report, out, indent=2, ensure_ascii=False)
            out.write("\n")
        self.stdout.write(json.dumps(report["summary"], indent=2))
        if report["summary"]["errors"] or report["summary"]["checks_failed"]:
            raise CommandError(f"Evaluation needs attention; see {options['output']}")
