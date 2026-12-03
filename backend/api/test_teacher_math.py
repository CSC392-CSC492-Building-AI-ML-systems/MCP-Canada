"""The teacher's maths tools: compare_values and convert_dollars.

They call the app's own inflation code (api/inflation.py), so the model quotes numbers our
code produced instead of calculating. They refuse numbers that never appeared on screen or
in an earlier tool result.
"""
import json
from decimal import Decimal
from unittest import mock

from django.test import SimpleTestCase

from .agent import SYSTEM_PROMPT, TeacherTools
from .inflation import YEAR_COMPLETE, AnnualCpi, CpiSource, CpiTable, InflationDataUnavailable

_quiet = mock.patch("api.agent.log")


def setUpModule():
    _quiet.start()


def tearDownModule():
    _quiet.stop()


def cpi_table():
    """A small CPI table: prices rise 10% from 2010 to 2020 and 20% from 2011 to 2021."""
    values = {2010: "100", 2011: "120", 2020: "110", 2021: "144", 2025: "160"}
    years = {year: AnnualCpi(year=year, value=Decimal(value), months_counted=12, status=YEAR_COMPLETE)
             for year, value in values.items()}
    source = CpiSource(id="bank-of-canada-cpi", title="Consumer Price Index", publisher="Bank of Canada",
                       url="https://example.org/cpi", retrieved_at=None)
    return CpiTable(years=years, source=source)


SCREEN = {"title": "West Humber-Clairville", "profiles": [
    {"year": 2011, "rent": "945.00000000", "population": "33,312"},
    {"year": 2021, "rent": "1376", "population": "33100", "income": "92000"},
    {"year": 2011, "income": "70000"},
]}


def run(tools, name, **args):
    return json.loads(tools.run(name, args))


class CompareValuesTests(SimpleTestCase):
    def test_dollar_change_before_and_after_inflation(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "compare_values", from_value=945, from_year=2011, to_value=1376,
                     to_year=2021, dollars=True)
        self.assertEqual(result["change"], "431.00")
        self.assertEqual(result["percent_change"], "45.6")
        self.assertEqual(result["inflation_percent"], "20.0")
        self.assertEqual(result["from_value_in_to_year_dollars"], "1134.00")
        self.assertEqual(result["real_change_percent"], "21.3")
        self.assertIn("not a Toronto housing or rent index", result["cpi_note"])
        self.assertEqual(result["cpi_source"]["publisher"], "Bank of Canada")
        self.assertIn("https://example.org/cpi", [s.get("url") for s in tools.sources])

    def test_counts_are_not_adjusted_for_inflation(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "compare_values", from_value=33312, from_year=2011, to_value=33100,
                     to_year=2021, dollars=False)
        self.assertEqual(result["change"], "-212")
        self.assertEqual(result["percent_change"], "-0.6")
        self.assertIn("not a dollar amount", result["inflation"])
        self.assertNotIn("real_change_percent", result)

    def test_census_income_uses_the_year_it_refers_to(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "compare_values", from_value=70000, from_year=2011, to_value=92000,
                     to_year=2021, dollars=True, census_measure="income")
        self.assertEqual((result["from_year"], result["to_year"]), (2010, 2020))
        self.assertEqual(result["inflation_percent"], "10.0")
        self.assertIn("year before the Census", result["note_on_years"])

    def test_refuses_a_number_that_no_tool_returned(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "compare_values", from_value=500, from_year=2011, to_value=1376,
                     to_year=2021, dollars=True)
        self.assertIn("not on screen or in an earlier tool result", result["error"])

    def test_accepts_numbers_from_an_earlier_tool_result(self):
        def fetch(tool, arguments, *, max_age, client=None):
            return {"status": "fresh", "error": None, "data": [{"value": "1,215"}],
                    "source": {"tool": tool, "url": "https://example.org/x"}}
        tools = TeacherTools({}, fetch=fetch, cpi_table=cpi_table())
        tools.run("get_canada_data", {"tool": "toronto_get_neighbourhood_profile", "arguments": {}})
        tools.run("get_canada_data", {"tool": "toronto_get_neighbourhood_profile", "arguments": {}})
        result = run(tools, "compare_values", from_value=1215, from_year=2011, to_value=1215,
                     to_year=2021, dollars=False)
        self.assertEqual(result["percent_change"], "0.0")

    def test_a_maths_result_cannot_be_reused_as_input(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        run(tools, "compare_values", from_value=945, from_year=2011, to_value=1376, to_year=2021, dollars=True)
        result = run(tools, "convert_dollars", amount=1134, from_year=2021)
        self.assertIn("error", result)

    def test_missing_cpi_still_gives_the_published_change(self):
        tools = TeacherTools(SCREEN)
        with mock.patch("api.agent.inflation.load_cpi_table", side_effect=InflationDataUnavailable("CPI not loaded.")):
            result = run(tools, "compare_values", from_value=945, from_year=2011, to_value=1376,
                         to_year=2021, dollars=True)
        self.assertEqual(result["percent_change"], "45.6")
        self.assertIn("Not adjusted: CPI not loaded.", result["inflation"])

    def test_bad_input_is_an_error_not_a_crash(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "compare_values", from_value=945, from_year="soon", to_value=1376,
                     to_year=2021, dollars=True)
        self.assertIn("Could not calculate that", result["error"])


class ConvertDollarsTests(SimpleTestCase):
    def test_defaults_to_the_latest_full_cpi_year(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "convert_dollars", amount=945, from_year=2011)
        self.assertEqual(result["to_year"], 2025)
        self.assertEqual(result["adjusted_value"], "1260.00")
        self.assertEqual(result["status"], "adjusted")

    def test_a_year_without_cpi_is_not_adjusted(self):
        tools = TeacherTools(SCREEN, cpi_table=cpi_table())
        result = run(tools, "convert_dollars", amount=945, from_year=2011, to_year=2016)
        self.assertEqual(result["status"], "not_adjusted")
        self.assertIsNone(result["adjusted_value"])
        self.assertIn("2016", result["reason"])


class MathsPromptTests(SimpleTestCase):
    def test_prompt_sends_calculations_to_the_app_tools(self):
        self.assertIn("use\n  compare_values or convert_dollars with values a tool returned", SYSTEM_PROMPT)
        self.assertIn("Never calculate anything yourself", SYSTEM_PROMPT)
        self.assertNotIn("say the app does not compute that", SYSTEM_PROMPT)
        self.assertIn("Never compare a monthly rent with an\n  annual income", SYSTEM_PROMPT)

    def test_both_tools_are_offered_to_the_models(self):
        names = [d["name"] for d in TeacherTools({}).declarations]
        self.assertIn("compare_values", names)
        self.assertIn("convert_dollars", names)
