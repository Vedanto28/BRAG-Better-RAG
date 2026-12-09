# Phase 4 backend knowledge expansion

Starting point `e1f4a22df1b42f69a2e2a37087b7814434490735`, branch `feat/backend-knowledge-expansion`. Three batches add 10 Node/Express, 10 PostgreSQL and 10 HTTP/authentication general parents, each with one answer and three alternative phrasings. Existing 44 diagnostic parents and 44 legacy general parents are unchanged. The 30 additions make the current distribution 44 diagnostic and 220 general.

| Measure | Before | After |
| --- | ---: | ---: |
| Parents | 234 | 264 |
| Chunks | 266 | 296 |
| Answers | 170 | 200 |
| Question phrasings | 656 | 776 |

Release identity: `2f2de90b33f0a958e499c74a7a32972f09fa2d207d43c0d49b05bc346576c7b4`. Corpus identity: `cee9d7aab22645f717ce1dbda6b94e4ee532ae7eceb4aa5740317f3acfcacc4a`. The manifest pins individual source, domain and QA files. Release validation finds no exact or near duplicate pairs at the existing 0.65 threshold and no canonical QA conflicts; it does not prove semantic uniqueness or correctness. Four earlier source attempts remain quarantined.

The records are original summaries based on agent inspection of [Node event loop](https://nodejs.org/learn/asynchronous-work/event-loop-timers-and-nexttick), [Node workers](https://nodejs.org/api/worker_threads.html), [Node events](https://nodejs.org/api/events.html), [Node I/O](https://nodejs.org/learn/asynchronous-work/dont-block-the-event-loop), [Express routing](https://expressjs.com/en/guide/routing/), [Express middleware](https://expressjs.com/en/guide/using-middleware/), [PostgreSQL 17 constraints](https://www.postgresql.org/docs/17/ddl-constraints.html), [transactions](https://www.postgresql.org/docs/17/tutorial-transactions.html), [query planning](https://www.postgresql.org/docs/17/using-explain.html), [IETF bearer tokens](https://www.rfc-editor.org/info/rfc6750/), and [MDN HTTP documentation](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies). Per-record URLs, sections, applicability and review notes are in the source catalog. Agent source inspection is not independent factual or licence review; both remain pending. The summaries do not copy complete documentation pages.

## Evaluation

The previous corrected baseline is preserved in [phase-4-corrected-baseline.json](phase-4-corrected-baseline.json). The same historical fixtures run against this release in [phase-4-backend-regression.json](phase-4-backend-regression.json): 42/272 routine questions accepted, including 2/20 prospective routine questions, unchanged from baseline. Labels are agent-authored target checks, not independent factual adjudication. The prospective set was previously inspected and is regression data, not a new held-out test.

Every new answer was exercised using its canonical question and three authored variations, with results and per-query decisions in [phase-4-backend-expansion-evaluation.json](phase-4-backend-expansion-evaluation.json). The gate accepted 27/30 canonical questions and 23/90 variations; each accepted answer selected its expected parent, reconstructed its cited source spans and reported zero external calls. Three canonical questions were marked ambiguous. Among variations, 47 were ambiguous, 19 were insufficient and one required synthesis. Six additional agent-authored natural paraphrases were all rejected as insufficient. This is a small targeted sample, not a population estimate or an independent correctness assessment. Fact support is checked against exact governed source spans and target parent; it does not measure complete answer quality or factual correctness. The evaluator blocks fetch; accepted local responses report zero embedding, generation and MCP calls. No production provider or database was used.

`npm run validate:knowledge`, `validate:release`, `test:local`, `test:offline` and `plan:knowledge-embeddings` pass locally. The offline runner includes 190 node tests and additional mocked suites, including 61 reliability cases. Embedding planning is offline; it does not generate vectors. Hosted PostgreSQL uses fixture vectors, not semantic embeddings. Previous historical evaluation files are unchanged.

The content target for this pass is met, but local answering remains too restrictive for many natural requests. Independent source/licence and answer review, broader question evaluation, real embedding/semantic evaluation and existing Phase 3 context limitations remain open. This is suitable for experimental review as a draft, subject to CI and review; **production activation remains NO-GO**. Keep legacy retrieval and local answering disabled until separately authorized. No Graph RAG, live ingestion or schema changes were performed.
