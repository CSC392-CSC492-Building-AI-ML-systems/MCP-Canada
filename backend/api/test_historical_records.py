"""Historical records: the file loads, lookups find the right neighbourhood and years, and the
teacher tool returns quotes with their sources (or a clear note when nothing is linked)."""
import json

from django.test import SimpleTestCase

from . import historical_records
from .agent import SYSTEM_PROMPT, TeacherTools


class RecordsFileTests(SimpleTestCase):
    def test_every_record_is_complete_and_from_2000_on(self):
        records = historical_records.load_records()
        self.assertGreater(len(records), 40)
        for record in records:
            with self.subTest(record=record["id"]):
                self.assertGreaterEqual(record["start_year"], 2000)
                self.assertTrue(record["quotes"])
                self.assertTrue(record["publisher"])
                self.assertTrue(record["url"].startswith("https://"))
                self.assertIsInstance(record["states_cause"], bool)

    def test_ids_are_unique(self):
        ids = [r["id"] for r in historical_records.load_records()]
        self.assertEqual(len(ids), len(set(ids)))

    def test_raw_file_has_nothing_before_2000(self):
        raw = json.loads(historical_records.RECORDS_FILE.read_text(encoding="utf-8"))["records"]
        self.assertEqual([r["id"] for r in raw if r["start_year"] < 2000], [])


class LookupTests(SimpleTestCase):
    def test_resolves_names_numbers_and_ids(self):
        self.assertEqual(historical_records.resolve("Regent Park"), ["toronto-158-72"])
        self.assertEqual(historical_records.resolve("regent park"), ["toronto-158-72"])
        self.assertEqual(historical_records.resolve("72"), ["toronto-158-72"])
        self.assertEqual(historical_records.resolve("toronto-158-72"), ["toronto-158-72"])
        self.assertEqual(historical_records.resolve(""), [])

    def test_older_140_id_maps_to_the_2021_neighbourhood(self):
        self.assertIn("toronto-158-72", historical_records.resolve("toronto-140-72"))

    def test_year_filter_keeps_overlapping_periods(self):
        star = "trinity-bellwoods-gentrification-star-2016"  # 2006-2015
        ids = lambda a, b: [r["id"] for r in historical_records.records_for("toronto-158-81", a, b)]
        self.assertIn(star, ids(2010, 2012))
        self.assertIn(star, ids(2001, 2006))
        self.assertNotIn(star, ids(2016, 2021))
        self.assertIn(star, ids(None, None))

    def test_open_ended_records_run_to_today(self):
        found = historical_records.records_for("toronto-158-55", 2021, 2021)
        self.assertIn("toronto-158-55-nia", [r["id"] for r in found])


class TeacherToolTests(SimpleTestCase):
    def call(self, **args):
        tools = TeacherTools({})
        return tools, json.loads(tools.run("get_historical_records", args))

    def test_returns_quotes_and_records_each_source_once(self):
        tools, result = self.call(neighbourhood="toronto-158-72")
        publishers = {r["publisher"] for r in result["records"]}
        self.assertIn("Canada Mortgage and Housing Corporation (Housing Observer)", publishers)
        self.assertTrue(all(r["quotes"] for r in result["records"]))
        self.assertEqual(len(tools.sources), len(result["records"]))
        self.assertTrue(all(s["tool"] == "historical_records" for s in tools.sources))

    def test_nothing_linked_is_a_note_not_an_error(self):
        tools, result = self.call(neighbourhood="Nowhere Park")
        self.assertIn("No verified historical records linked", result["note"])
        self.assertEqual(tools.sources, [])

    def test_query_finds_places_that_are_not_neighbourhoods(self):
        _, result = self.call(query="Honest Ed's")
        self.assertTrue(result["records"])
        self.assertTrue(all(r["neighbourhood"] == "Annex" for r in result["records"]))

    def test_period_and_published_date_are_kept_apart(self):
        _, result = self.call(neighbourhood="Annex")
        mirvish = next(r for r in result["records"] if "890" in " ".join(r["quotes"]))
        self.assertEqual(mirvish["period_covered"], "2016-present")
        self.assertEqual(mirvish["published"], "date not shown on the source")

    def test_bad_year_is_an_error(self):
        _, result = self.call(neighbourhood="72", start_year="the 2010s")
        self.assertIn("whole years", result["error"])

    def test_tool_is_offered_to_the_model(self):
        self.assertIn("get_historical_records", [d["name"] for d in TeacherTools.declarations])

    def test_prompt_says_to_quote_records_and_not_stretch_them(self):
        self.assertIn("call get_historical_records", SYSTEM_PROMPT)
        self.assertIn("never stretch it to other years", SYSTEM_PROMPT)
        self.assertIn("no verified historical records are", SYSTEM_PROMPT)
        self.assertIn("pass\n  its name as query", SYSTEM_PROMPT)
        self.assertIn("period_covered is", SYSTEM_PROMPT)
