# teacher-verifier

Multi-source cross-validation for scraped teacher rosters. Answers the
question: **"Does this named teacher actually currently work at this
school?"**

Built because the client's boss doesn't trust scraped school staff pages —
school websites are sometimes stale, and a name on a staff page isn't
proof the person still teaches there.

## How it works

For every `(school, teacher_name)` tuple returned by the scraper pipeline,
run six independent validators in parallel. Each returns one of:

- `confirmed` — the validator found the teacher at the school
- `contradicted` — the validator found the teacher at a *different* school
- `unknown` — no signal

Then score:

| Confirmations | Tier |
|---|---|
| 3+ | `VERIFIED` |
| 2 | `LIKELY` |
| 1 | `WEAK` |
| 0 | `STALE_SUSPECT` |
| 2+ contradictions (any confirmations) | `STALE_SUSPECT` |

## Validators

| Validator | Tool | Cost per teacher |
|---|---|---|
| LinkedIn (current role match) | Stagehand + Claude Sonnet 4.6 | ~$0.02–0.05 |
| State teaching-license DB | Stagehand + Claude (per-state dispatch) | ~$0.02–0.04 |
| School athletics roster | Stagehand + Claude | ~$0.01–0.03 |
| Wayback Machine (name on page 12/24mo ago) | scripted, free | $0 |
| Serper (Google site-search) | REST | ~$0.003 |
| Apollo.io | REST | ~$0.001 |

## Setup

```bash
cd ~/WebstormProjects/teacher-verifier
npm install
npx playwright install chromium
cp .env.example .env   # fill in DATABASE_URL, ANTHROPIC_API_KEY, SERPER_API_KEY, APOLLO_API_KEY
npm run migrate        # creates extracted_teachers, teacher_validation_runs, teacher_validation_scores
```

## Run

```bash
# 20-teacher smoke test
npx tsx src/index.ts --sample 20

# bigger sample
npx tsx src/index.ts --sample 500

# all unvalidated teachers
npx tsx src/index.ts --all
```

## Reading results

Results live in three Postgres tables in the external DB:

- `public.extracted_teachers` — input (populated by Daamin's scraper)
- `public.teacher_validation_runs` — per-validator audit trail
- `public.teacher_validation_scores` — rolled-up tier per teacher

Boss-facing SQL:

```sql
SELECT tier, COUNT(*) AS teachers
  FROM public.teacher_validation_scores
 GROUP BY tier ORDER BY
   CASE tier WHEN 'VERIFIED' THEN 1 WHEN 'LIKELY' THEN 2
             WHEN 'WEAK' THEN 3 ELSE 4 END;
```

## Why Stagehand over raw Playwright

- LinkedIn, state license sites, athletics pages all have anti-scraping +
  wildly varying layouts.
- Stagehand gives us an LLM-driven `page.act("click the first …")` and
  structured `page.extract({schema})`. Layout changes don't break scripts
  the way they do with hand-written selectors.
- Tradeoff: each browser-driven validator costs ~$0.02–0.05 in LLM calls
  per teacher. Acceptable at the scale we need.
