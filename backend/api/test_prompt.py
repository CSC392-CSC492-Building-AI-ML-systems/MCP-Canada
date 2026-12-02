"""Checks that the teacher's prompt keeps the project plan's rules on causes, scope
and wording. These only catch a rule being deleted. Whether the model follows them is
checked by asking it real questions."""
from django.test import SimpleTestCase

from .agent import SYSTEM_PROMPT


class PromptRulesTests(SimpleTestCase):
    def test_no_invented_causes(self):
        self.assertIn("never invent causes or trends", SYSTEM_PROMPT)
        self.assertIn("Give a cause only if a tool", SYSTEM_PROMPT)

    def test_suggests_evidence_when_the_data_cannot_say_why(self):
        self.assertIn("must end by suggesting what evidence could answer the question", SYSTEM_PROMPT)

    def test_ranking_questions_are_explained_from_the_scores(self):
        self.assertIn("does not apply to why one neighbourhood ranks", SYSTEM_PROMPT)

    def test_ranking_answers_show_scores_weights_and_real_sources(self):
        self.assertIn("give each neighbourhood's match_score and the weight", SYSTEM_PROMPT)
        self.assertIn("use only what its method names", SYSTEM_PROMPT)

    def test_declines_questions_outside_the_app(self):
        self.assertIn("Stay within the app", SYSTEM_PROMPT)
        self.assertIn("point to an official resource", SYSTEM_PROMPT)

    def test_questions_about_the_data_stay_in_scope(self):
        self.assertIn("what is a median?", SYSTEM_PROMPT)

    def test_careful_wording_for_safety_income_and_communities(self):
        self.assertIn("Never use stereotypes", SYSTEM_PROMPT)
        self.assertIn("Describe safety only with sourced figures", SYSTEM_PROMPT)
        for label in ('"dangerous"', '"safe"', '"poor"', '"rich"'):
            self.assertIn(label, SYSTEM_PROMPT)
