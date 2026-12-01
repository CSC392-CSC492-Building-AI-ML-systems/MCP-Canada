# Recorded teacher evaluation - November 30, 2026

This snapshot evaluates agent revision `e93f20b` (PR #42) with corpus revision `bf6b10b`.
It contains 60 questions per provider, all completed after paced retries of execution errors.
The same frozen screen inputs were used for both providers. These are test fixtures, not a
fresh export of the current application screen. All human reviews remain pending.

- [Results and known limitations](results.md): every automated outcome and failure reason.
- [Exact answers](answers.json): each question with Claude and Gemini responses together.
- [Human review worksheet](human-review.csv): one row per question/provider; enter Pass,
  Fail or Unsure, evidence notes and reviewer. Automated results stay separate.
- Screen fixture definitions: [contexts.py](../../backend/api/evals/contexts.py).

Automated results: Claude 33 pass / 27 fail; Gemini 49 pass / 11 fail. No execution errors
remain. A pass does not prove factual accuracy, especially for historical abstention cases.
See the report for a relevance failure that passed automated checks and two fixture issues
(burden definition and incomplete score factors). Do not treat those fixtures as ground truth.

The full live run used exact models `claude-haiku-5-5` and `gemini-3.5-flash-lite`,
1,024 output tokens per request and up to seven requests per case. SDK retries were disabled;
Gemini recovery used at least 15 seconds between requests and a bounded quota cooldown.
Failed answers were not retried for a better score. Earlier execution attempts were retained
locally. Estimated successful-call list prices including the smoke test were about USD 0.24;
actual billing/free-tier eligibility depends on the provider account.

Only the synthetic evaluation profile was sent. This snapshot excludes credentials, local
absolute paths, full external tool payloads and usage ledgers. Full tool evidence is retained
locally for audit. The side-by-side PDF and HTML review copies are private local artifacts
and are intentionally not committed.
