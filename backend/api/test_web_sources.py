"""Backup web search: trusted sites only, cited text only, saved records always checked first."""
import json
from types import SimpleNamespace as NS

from django.test import SimpleTestCase

from . import web_sources
from .agent import SYSTEM_PROMPT, TeacherTools
from .evals.grading import unsourced_quotes


def cite(quote, url="https://www.cbc.ca/news/thorncliffe", title="Thorncliffe Park story"):
    return NS(type="web_search_result_location", cited_text=quote, url=url, title=title, encrypted_index="x")


def search_response(*citations, page_age="March 3, 2024", url="https://www.cbc.ca/news/thorncliffe"):
    return NS(content=[
        NS(type="server_tool_use", name="web_search", input={"query": "q"}),
        NS(type="web_search_tool_result", content=[NS(type="web_search_result", url=url, title="t",
                                                       page_age=page_age, encrypted_content="e")]),
        NS(type="text", text="Summary the teacher never sees.", citations=list(citations)),
    ])


class FakeClient:
    def __init__(self, response=None, error=None):
        self.response, self.error, self.requests = response, error, []
        self.messages = self

    def create(self, **request):
        self.requests.append(request)
        if self.error:
            raise self.error
        return self.response


class SearchTests(SimpleTestCase):
    def test_returns_only_cited_text_with_title_date_and_link(self):
        client = FakeClient(search_response(cite("Many newcomers first settle in Thorncliffe Park.")))
        found = web_sources.search("Why do newcomers settle here?", "Thorncliffe Park", client=client)
        self.assertEqual(found["web_sources"], [{
            "quote": "Many newcomers first settle in Thorncliffe Park.", "title": "Thorncliffe Park story",
            "url": "https://www.cbc.ca/news/thorncliffe", "page_date": "March 3, 2024"}])
        self.assertIn("NOT checked", found["unverified"])
        self.assertNotIn("Summary the teacher never sees", json.dumps(found))

    def test_search_is_limited_to_trusted_sites_without_wikipedia(self):
        client = FakeClient(search_response())
        web_sources.search("Why?", "Annex", client=client)
        tool = client.requests[0]["tools"][0]
        self.assertEqual((tool["type"], tool["name"]), ("web_search_20250305", "web_search"))
        self.assertIn("toronto.ca", tool["allowed_domains"])
        self.assertIn("statcan.gc.ca", tool["allowed_domains"])
        self.assertFalse(any("wikipedia" in d for d in tool["allowed_domains"]))
        self.assertLessEqual(tool["max_uses"], 3)
        self.assertIn("Annex", client.requests[0]["messages"][0]["content"])
        self.assertGreaterEqual(client.requests[0]["max_tokens"], 4096)
        self.assertEqual(client.requests[0]["output_config"], {"effort": "low"})

    def test_drops_old_pages_wikipedia_and_duplicates(self):
        old = search_response(cite("An old page about the area."), page_age="May 1, 1998")
        self.assertIn("note", web_sources.search("Why?", client=FakeClient(old)))
        wiki = cite("From the encyclopedia.", url="https://en.wikipedia.org/wiki/X")
        same = cite("Said twice in the answer.")
        found = web_sources.search("Why?", client=FakeClient(search_response(wiki, same, same)))
        self.assertEqual([q["quote"] for q in found["web_sources"]], ["Said twice in the answer."])

    def test_errors_become_notes_not_crashes(self):
        self.assertIn("error", web_sources.search("Why?", client=FakeClient(error=RuntimeError("down"))))
        error_block = NS(content=[NS(type="web_search_tool_result",
                                     content=NS(type="web_search_tool_result_error", error_code="unavailable"))])
        self.assertIn("note", web_sources.search("Why?", client=FakeClient(error_block)))
        self.assertIn("error", web_sources.search("  ", client=FakeClient()))

    def test_retries_without_sites_the_crawler_cannot_read(self):
        class BlockingClient(FakeClient):
            def create(self, **request):
                self.requests.append(request)
                if len(self.requests) == 1:
                    raise RuntimeError("Error code: 400 - {'message': \"The following domains are not accessible "
                                       "to our user agent: ['cbc.ca']. Read more: https://support.anthropic.com\"}")
                return self.response
        client = BlockingClient(search_response(cite("Many newcomers first settle in Thorncliffe Park.")))
        found = web_sources.search("Why?", "Thorncliffe Park", client=client)
        self.assertEqual(len(client.requests), 2)
        self.assertNotIn("cbc.ca", client.requests[1]["tools"][0]["allowed_domains"])
        self.assertEqual(len(found["web_sources"]), 1)

    def test_star_is_not_searched(self):
        self.assertNotIn("thestar.com", web_sources.TRUSTED_DOMAINS)

    def test_no_key_means_no_search(self):
        with self.settings():
            import os
            saved = os.environ.pop("ANTHROPIC_API_KEY", None)
            try:
                self.assertIn("not available", web_sources.search("Why?")["note"])
            finally:
                if saved is not None:
                    os.environ["ANTHROPIC_API_KEY"] = saved


class TeacherToolTests(SimpleTestCase):
    def tools(self, found=None):
        calls = []

        def fake_search(question, neighbourhood):
            calls.append((question, neighbourhood))
            return found or {"unverified": "x", "web_sources": [
                {"quote": "Many newcomers first settle here.", "title": "Story", "url": "https://www.cbc.ca/a",
                 "page_date": "2024"}]}
        return TeacherTools({}, web_search=fake_search), calls

    def test_refuses_until_saved_records_were_checked(self):
        tools, calls = self.tools()
        result = json.loads(tools.run("search_trusted_web", {"question": "Why?"}))
        self.assertIn("call get_historical_records", result["error"])
        self.assertEqual(calls, [])

    def test_runs_after_records_and_lists_its_sources_as_unverified(self):
        tools, calls = self.tools()
        tools.run("get_historical_records", {"neighbourhood": "Nowhere Park"})
        result = json.loads(tools.run("search_trusted_web", {"question": "Why?", "neighbourhood": "Thorncliffe Park"}))
        self.assertEqual(calls, [("Why?", "Thorncliffe Park")])
        self.assertEqual(result["web_sources"][0]["url"], "https://www.cbc.ca/a")
        self.assertEqual(tools.sources[-1], {"tool": "trusted_web_search", "api": "Story (web search, not verified)",
                                             "url": "https://www.cbc.ca/a"})
        self.assertEqual(len(tools.results), 2)

    def test_only_one_search_per_question(self):
        tools, calls = self.tools()
        tools.run("get_historical_records", {"neighbourhood": "Nowhere Park"})
        tools.run("search_trusted_web", {"question": "Why?"})
        again = json.loads(tools.run("search_trusted_web", {"question": "Why else?"}))
        self.assertIn("already used", again["error"])
        self.assertEqual(len(calls), 1)

    def test_tool_is_offered_and_the_prompt_sets_its_rules(self):
        self.assertIn("search_trusted_web", [d["name"] for d in TeacherTools.declarations])
        self.assertIn("you must call search_trusted_web once before answering", SYSTEM_PROMPT)
        self.assertIn("comes from a web\n  search, not a verified record", SYSTEM_PROMPT)
        self.assertIn("never Wikipedia", SYSTEM_PROMPT)


class QuoteCheckTests(SimpleTestCase):
    def test_quotes_must_appear_in_a_tool_result(self):
        results = [json.dumps({"quotes": ["At the time, the neighbourhood’s buildings needed upgrades"]},
                              ensure_ascii=False)]
        self.assertEqual(unsourced_quotes('CMHC says "At the time, the neighbourhood\'s buildings needed upgrades."',
                                          results), [])
        self.assertEqual(unsourced_quotes('It says “newcomers chose it for cheap rent and jobs”.', results),
                         ["newcomers chose it for cheap rent and jobs"])

    def test_short_phrases_and_ellipses(self):
        results = ['{"quote": "The plan was adopted in 2010 by City Council after a long study"}']
        self.assertEqual(unsourced_quotes('"date not shown"', results), [])
        self.assertEqual(unsourced_quotes('"The plan was adopted in 2010 ... after a long study"', results), [])
