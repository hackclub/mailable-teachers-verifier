# Troubleshooting

Common failures and how to resolve them. Keep this updated when you hit something new.

## Install / Setup

### `npm install` fails on `playwright`

Playwright is a peer dep of Stagehand. If npm's lockfile conflicts, delete `node_modules` + `package-lock.json` and reinstall:

```sh
rm -rf node_modules package-lock.json
npm install
npx playwright install chromium
```

### `npx playwright install chromium` hangs

Network firewall blocking the CDN. Try again from a different network, or set `PLAYWRIGHT_DOWNLOAD_HOST` to the internal mirror if your org has one.

### `DATABASE_URL is required`

`.env` is missing or not being loaded. Check:

```sh
ls -la .env
grep DATABASE_URL .env
```

If `.env` exists but isn't loading, ensure the script starts with `import "dotenv/config";` — this is the first line of both `src/index.ts` and `scripts/migrate.ts`.

### Migration fails: `relation "public.high_schools" does not exist`

The external DB doesn't have the scraper's tables yet. `extracted_teachers` has a FK to `high_schools` and won't create without it. Solution: coordinate with Dhamari — the scraper must have seeded the master roster first.

## Runtime / Validators

### Every validator returns `unknown`

Check errors in the runs table:

```sql
SELECT validator, error, COUNT(*)
  FROM public.teacher_validation_runs
 WHERE run_at > NOW() - INTERVAL '10 min'
   AND verdict = 'unknown'
   AND error IS NOT NULL
 GROUP BY 1, 2
 ORDER BY 3 DESC;
```

Common root causes:

- Missing `ANTHROPIC_API_KEY` → every Stagehand validator errors with auth failure.
- Missing `SERPER_API_KEY` or `APOLLO_API_KEY` → those specific validators return `"unknown"` with `error: "X not set"`.
- `DATABASE_URL` is wrong → the run never inserts; check `console.log` output.

### Chromium zombies

```sh
ps aux | grep -i chromium | grep -v grep
```

Long-running Chromium processes after the script exited = a validator crashed outside its `finally`. Kill them:

```sh
pkill -f "Chromium\|chromium"
```

Then patch the validator: every Stagehand instance must be closed in `finally`, not just the happy path.

### `Cannot find module './scoring'` at runtime

ESM import extension issue. All relative imports must end in `.js`:

```ts
// wrong
import { aggregate } from "./scoring";
// correct
import { aggregate } from "./scoring.js";
```

TypeScript compiles the first one fine, Node runtime crashes.

### `Cannot find name 'Stagehand'`

```sh
npm install @browserbasehq/stagehand
```

The dep is in `package.json`; `npm install` should have pulled it. If not, something's wrong with your node_modules — reinstall.

### Stagehand model errors

```
BadRequestError: model 'claude-sonnet-4-6' not found
```

Model name mismatch with the Anthropic SDK's expectations. Verify `VERIFIER_MODEL` matches an actual model ID the SDK version supports. Check `node_modules/@anthropic-ai/sdk/…` for the available model list.

### LinkedIn login wall every time

Expected for ~30% of queries — the validator returns `unknown` and moves on. If it's 100%:

- Your Chromium is being IP-blocked (happens after many searches from the same IP).
- Fix: slow down — reduce `MAX_CONCURRENT_BROWSERS` to 1, add a random 2–5s jitter between calls.
- Or: move to Browserbase cloud with residential IPs.

### State license validator returns `unknown` for a state in DISPATCH

The state's website layout changed. Stagehand's LLM-driven nav should adapt, but if it's failing:

1. Open the state's lookup URL manually. Does the form still exist?
2. Update the prompt in `DISPATCH[stateCode].prompt` with anything new (e.g. "click Accept on the privacy banner first").
3. Smoke-test that one validator in isolation: `npx tsx scripts/debug_state_license.ts`.

### Serper rate-limit

```
serper: HTTP 429 Too Many Requests
```

Drop Serper concurrency. Easiest fix: in `runner.ts`, move Serper out of `Promise.all` and call it sequentially after the browser validators. Slower but respects the free-tier limits.

### Apollo returns `"person not found"`

Expected. Apollo's org coverage for US K-12 schools is patchy — especially for small rural districts. `unknown` is the correct verdict.

## Scoring / Results

### All teachers are `STALE_SUSPECT`

Scoring thinks no validator is confirming. Inspect runs:

```sql
SELECT teacher_id, validator, verdict
  FROM public.teacher_validation_runs
 WHERE teacher_id = (SELECT MIN(teacher_id) FROM public.teacher_validation_scores
                      WHERE tier = 'STALE_SUSPECT')
 ORDER BY run_at;
```

If verdicts are all `unknown`, that's an infrastructure problem (keys, network). If there are `confirmed` rows but the score is `STALE_SUSPECT`, the scoring function has a bug — check `src/orchestrator/scoring.ts::aggregate()` with a failing case as a unit test.

### Unexpectedly high `VERIFIED` rate

If >90% of teachers come back `VERIFIED`, something's rubber-stamping:

- Validators might be returning `confirmed` without evidence. Check `evidence_snippet IS NOT NULL` for those rows.
- Scoring might be off. Manually trace aggregate() with a real teacher's runs.
- LLM might be over-confident. Inspect the actual LinkedIn/athletics pages — do they really show the teacher?

## Database

### Migration appears to run but schema didn't change

Migrations must be **idempotent**. If a previous run created the table successfully, `CREATE TABLE IF NOT EXISTS` is a no-op. To actually change a column, write a new migration that `ALTER`s it.

### `duplicate key value violates unique constraint "extracted_teachers_hs_id_first_name_last_name_key"`

Someone is trying to insert a teacher that already exists. We don't insert from this repo — check whether the scraper's handoff script is re-inserting.

### Pool exhaustion under load

`pool.max` is 10. If you see "connection terminated, queue full", either:

1. A query isn't being awaited, leaking connections. Grep for `pool.query` without `await`.
2. Concurrency is too high. Drop `MAX_CONCURRENT_BROWSERS`.

## Meta

### Git hooks won't run

```sh
git config core.hooksPath scripts/githooks
```

Verify:

```sh
git config --get core.hooksPath
# should print: scripts/githooks
```

Don't bypass with `--no-verify`.

### Pre-commit fails on a clean `git commit`

Hooks run `npm run typecheck` first. If that fails on code you didn't touch, someone landed broken TS. Fix or ping Dhamari; don't skip the hook.

---

Add to this file any failure you hit more than once. Future-you will thank you.
