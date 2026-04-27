# Architecture

## System context

`teacher-verifier` is one half of a two-repo teacher-outreach pipeline. The other half is the Python scraper at `~/GolandProjects/backgroun-jobs-09/08/`, which discovers school staff URLs and hands off to a human collaborator (Daamin) who extracts teacher names.

The split:

- **Scraper (Python)** — websites in, teacher names out. Outputs `public.extracted_teachers`.
- **teacher-verifier (this repo)** — names in, verified rosters out. Outputs `public.teacher_validation_scores`.

## Why this exists

Dhamari's boss doesn't trust raw scraped staff pages. His claim: "schools don't update their staff pages, so your names are stale." This repo answers the question "is this named person actually currently teaching at this school?" by checking N independent sources.

## Core model

For every `(teacher, school)` tuple:

```
Run 6 validators in parallel → each returns {verdict, confidence, source_url, snippet}
Aggregate verdicts → tier (VERIFIED | LIKELY | WEAK | STALE_SUSPECT)
Write one row to teacher_validation_scores
Write N rows to teacher_validation_runs (audit)
```

## Component layout

```
src/
├── index.ts                    CLI entrypoint (--sample / --all)
├── types.ts                    TeacherRef, ValidatorResult, ConfidenceTier
├── db/
│   └── client.ts               pg.Pool, query<T>() helper
├── validators/
│   ├── types.ts                Validator interface
│   ├── linkedin.ts             Stagehand + Sonnet
│   ├── stateLicense.ts         Stagehand + Sonnet, per-state dispatcher
│   ├── athletics.ts            Stagehand + Sonnet
│   ├── wayback.ts              scripted archive.org CDX
│   ├── serper.ts               scripted Google search API
│   └── apollo.ts               scripted Apollo.io people/match
├── orchestrator/
│   ├── runner.ts               fetch teachers → fan-out validators → persist
│   └── scoring.ts              pure aggregate(teacher, results) → tier
└── prompts/                    (reserved — free-form prompt assets)

migrations/
└── 001_teacher_validation.sql  creates extracted_teachers, runs, scores

scripts/
└── migrate.ts                  runs every migration in order
```

## Validators

Six validators. Each implements:

```ts
interface Validator {
  name: string;
  validate(t: TeacherRef): Promise<ValidatorResult>;
}
```

| Validator | Type | Authoritative? | Cost / teacher | When it fires |
|---|---|---|---|---|
| `linkedin` | Stagehand + Sonnet | Very high | $0.02–0.05 | Every teacher |
| `state_license` | Stagehand + Sonnet, per-state | Very high | $0.02–0.04 | Only if `school_state` in the 10-state dispatch |
| `athletics` | Stagehand + Sonnet | High | $0.01–0.03 | Every teacher |
| `wayback` | scripted | Medium | $0 | Every teacher with a `staff_url` |
| `serper` | scripted | Medium | $0.003 | Every teacher |
| `apollo` | scripted | Medium | $0.001 | Every teacher |

See `.claude/docs/VALIDATORS.md` for the detailed per-validator contract.

## Orchestration

`src/orchestrator/runner.ts`:

1. Pulls N unvalidated teachers from `public.extracted_teachers` via LEFT JOIN on `_scores`.
2. Spawns a worker pool (`MAX_CONCURRENT_BROWSERS`, default 3).
3. Each worker runs all validators for one teacher in parallel (`Promise.all`).
4. Each validator's result is INSERTed into `teacher_validation_runs` immediately.
5. Aggregated score is UPSERTed into `teacher_validation_scores`.

The concurrency ceiling is set by Chromium memory, not network:

```
MAX_CONCURRENT_BROWSERS × (validators using Stagehand in parallel) = live Chromium sessions
3 × 3 = 9 live Chromium sessions — the upper bound on a laptop.
```

Scaling past a laptop means moving to Browserbase cloud (env vars already scaffolded in `.env.example`).

## Scoring

`src/orchestrator/scoring.ts::aggregate()` — pure function. Deterministic rules:

```
contradictions >= 2       → STALE_SUSPECT
confirmations  >= 3       → VERIFIED
confirmations  == 2       → LIKELY
confirmations  == 1       → WEAK
confirmations  == 0       → STALE_SUSPECT
```

No validator individually decides a tier. Each returns `confirmed`/`contradicted`/`unknown`; the orchestrator counts.

## Data flow end-to-end

```
┌────────────────────┐
│ Python scraper     │ — stages 1/2/2b produce staff_urls
│ (separate repo)    │
└─────────┬──────────┘
          │ Daamin extracts names
          ▼
┌────────────────────┐
│ extracted_teachers │ (this is our input)
└─────────┬──────────┘
          │ runner.ts fan-out
          ▼
┌─────────────────────────────────────────────────┐
│  LinkedIn │ StateLic │ Athletics │ Wayback │ ..  │ (parallel)
└─────────┬─────────┬─────────┬─────────┬─────────┘
          │         │         │         │
          └─────────┴────┬────┴─────────┘
                         ▼
                  teacher_validation_runs (append-only audit)
                         ▼
                  scoring.aggregate()
                         ▼
                  teacher_validation_scores (one row per teacher)
                         ▼
                  Metabase dashboard / CSV export for boss review
```

## External DB contract

Read-only:

- `public.high_schools(id, name, city, state, website, street_address, confidence)` — master roster.
- `public.staff_scrape_targets(hs_id, primary_url, ...)` — current ship-to-Daamin table.
- `public.extracted_teachers(teacher_id, hs_id, first_name, last_name, title, source_url)` — Daamin's output.

Read-write (owned):

- `public.teacher_validation_runs` — append-only.
- `public.teacher_validation_scores` — upsert on `teacher_id`.

## Configuration

All runtime config comes from `.env` via `dotenv`. See `.env.example` for the authoritative list. Never hardcode API keys, DB URLs, or model names.

## Logging

`console.log` only, for now. Structured logging is planned but not worth the dep weight at this scale. Format:

```
  [12/500] Jane Smith @ Amundsen High School → VERIFIED (c=3 x=0 ?=3)
```

Where `c=` confirmations, `x=` contradictions, `?=` unknowns.

## What's NOT in scope

- Scraping teacher names (scraper's job).
- Managing the master school roster (scraper's job).
- UI / Metabase dashboards (query results live in Postgres; dashboards are built in Metabase directly).
- Sending mail to teachers (downstream product, not this repo).
