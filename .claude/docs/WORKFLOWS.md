# Development Workflows and Guidelines

## Quick Start Checklist for New Features

### Before Starting

- [ ] Read `AGENTS.md` (entry guide).
- [ ] If touching a validator: read `.claude/docs/VALIDATORS.md`.
- [ ] If touching the DB schema or migrations: read `.claude/docs/DATABASE.md`.
- [ ] `git pull origin main`
- [ ] `npm install` if `package.json` changed since last session.
- [ ] `npx playwright install chromium` if Playwright was bumped.
- [ ] Verify `.env` has `DATABASE_URL`, `ANTHROPIC_API_KEY`, `SERPER_API_KEY`, `APOLLO_API_KEY`.

### Before Committing

- [ ] `npm run typecheck` passes.
- [ ] Smoke-tested against 20 real teachers (`npx tsx src/index.ts --sample 20`).
- [ ] If you added a validator: registered in `src/orchestrator/runner.ts::makeValidators()`.
- [ ] Commit message follows `type(scope): message` (see `.claude/docs/PR_STYLE_GUIDE.md`).

## Dev Loop

The primary dev loop is **watch + smoke**:

```sh
# Terminal 1 — watch mode (auto-recompile on save)
npm run dev

# Terminal 2 — smoke test whenever you need to verify a change end-to-end
npx tsx src/index.ts --sample 5
```

`tsx` runs TypeScript directly without a build step. There is no `dist/` to worry about during dev.

### Faster per-validator iteration

When debugging a single validator, don't run the full orchestrator. Import the validator and call it directly:

```ts
// scripts/debug_linkedin.ts
import "dotenv/config";
import { LinkedInValidator } from "../src/validators/linkedin.ts";

const v = new LinkedInValidator();
console.log(await v.validate({
  hs_id: 1474,
  school_name: "Amundsen High School",
  school_state: "IL",
  school_city: "Chicago",
  teacher_first: "Jane",
  teacher_last: "Smith",
}));
```

Run with: `npx tsx scripts/debug_linkedin.ts`

## Database Changes

See `.claude/docs/DATABASE.md` for the authoritative walkthrough. Short version:

1. Add a new `.sql` file to `migrations/` with a numeric prefix (`002_...sql`).
2. Write idempotent DDL — use `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`.
3. Run `npm run migrate` locally.
4. Verify the change in Metabase or `psql`.
5. If you changed the shape of `extracted_teachers`, coordinate with Daamin — his scraper writes to that table.

## Git Workflow

### Branches

```sh
# start a feature
git checkout -b feat/athletics-validator

# later, start a fresh one
git checkout main
git pull
git checkout -b fix/stagehand-timeout
```

### Commit format

`type(scope): message` — where `scope` is a real path that contains every changed file, or omitted for cross-cutting changes.

```
feat(src/validators): add school athletics validator
fix(src/orchestrator): close Stagehand in catch branch
docs(.claude/docs): add VALIDATORS.md
```

### Pushing

```sh
git push -u origin <branch-name>
```

Never `git push --force` unless Dhamari explicitly asks.

### Working on an existing branch

```sh
git fetch origin
git checkout branch-name
git pull origin branch-name
```

## Pre-commit Hooks

Install once per clone:

```sh
git config core.hooksPath scripts/githooks
```

The pre-commit hook runs:

1. `npm run typecheck` — blocks commit if TS errors.
2. Format check (prettier, if present).

**NEVER bypass with `--no-verify`.** If the hook fails, fix the issue and retry. Skipping hooks wastes CI cycles and is unacceptable.

`git commit` will appear to hang while hooks run. Do not interrupt.

## Interacting with the External DB

The repo reads from and writes to the external Postgres at `b.selfhosted.hackclub.com:3492`. This DB is shared with the Python scraper pipeline.

Tables we OWN and can freely change:

- `public.teacher_validation_runs`
- `public.teacher_validation_scores`

Tables we READ from but do NOT own:

- `public.extracted_teachers` — Daamin writes, we read.
- `public.high_schools` — the master roster, maintained by the scraper.
- `public.staff_scrape_targets` — denormalized ship table; we can JOIN to it for `staff_url`.

Never `DROP` or `TRUNCATE` a table we don't own. Never `ALTER` `extracted_teachers`' columns.

## Running Against Real Teachers (first time)

1. Confirm `extracted_teachers` has data: `SELECT COUNT(*) FROM public.extracted_teachers;`
2. `npx tsx src/index.ts --sample 5` — watch Chromium launch, verify runs land in `teacher_validation_runs`.
3. Check the row: `SELECT validator, verdict, evidence_snippet FROM public.teacher_validation_runs ORDER BY run_at DESC LIMIT 30;`
4. If anything looks wrong (all `unknown`, or all `confirmed` with no evidence), stop and inspect before scaling up.

## Cost Awareness

Every Stagehand-driven validator run is 3–10 LLM calls @ Sonnet pricing. Roughly:

| Scale | Cost |
|---|---|
| 20-teacher smoke | ~$1.50 |
| 500-teacher sample | ~$40 |
| 10k-teacher run | ~$800 |
| Full roster (~300k teachers) | ~$24k |

Always smoke at 20, then 500, before authorizing a full run. Confirm with Dhamari before anything over $100 of billable calls.

## When Things Go Wrong

See `.claude/docs/TROUBLESHOOTING.md`. Most common:

- Zombie Chromium → kill them: `pkill -f chromium`
- Stale `.env` → reload: re-source your shell, or restart `tsx watch`.
- LinkedIn login wall → expected. The validator handles this by returning `unknown`.

## Coordination with the Python Scraper

The scraper runs in `~/GolandProjects/backgroun-jobs-09/08/`. Changes that affect us:

- New `staff_urls` rows → nothing for us to do (we read via JOIN).
- Schema changes on `high_schools` or `extracted_teachers` → we update our query layer in `src/orchestrator/runner.ts`.
- Stage 3 (Daamin) output format changes → regenerate `extracted_teachers` migration and re-run.

Dhamari owns both sides, so schema changes are discussed cross-repo before landing.
