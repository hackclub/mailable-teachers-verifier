# Testing

## Philosophy

**No unit tests for validators.** Validators interact with real browsers on real websites with real LLMs. Mocked browser tests have passed for us while real runs failed — Stagehand's whole reason-to-exist is handling layout drift that mocks can't simulate.

Instead, every change gets smoke-tested against real teachers before merging.

## Smoke testing

Run a small sample, eyeball the output, scale up.

```sh
# 5 teachers — catches blatant bugs, takes ~2 min
npx tsx src/index.ts --sample 5

# 20 teachers — real-world mix, ~8 min
npx tsx src/index.ts --sample 20

# 500 teachers — pre-production check, ~3 hrs, costs ~$40
npx tsx src/index.ts --sample 500

# all unvalidated — only after Dhamari's approval
npx tsx src/index.ts --all
```

### What to look at

After a smoke run, inspect runs and scores:

```sql
-- Fresh verdicts by validator
SELECT validator, verdict, COUNT(*)
  FROM public.teacher_validation_runs
 WHERE run_at > NOW() - INTERVAL '15 min'
 GROUP BY 1, 2
 ORDER BY validator, verdict;

-- Tier distribution
SELECT tier, COUNT(*)
  FROM public.teacher_validation_scores
 WHERE scored_at > NOW() - INTERVAL '15 min'
 GROUP BY 1
 ORDER BY tier;

-- Sample some VERIFIED teachers with their evidence
SELECT s.tier, e.first_name, e.last_name, h.name AS school,
       r.validator, r.verdict, r.evidence_snippet, r.source_url
  FROM public.teacher_validation_scores s
  JOIN public.extracted_teachers e ON e.teacher_id = s.teacher_id
  JOIN public.high_schools h ON h.id = e.hs_id
  JOIN public.teacher_validation_runs r ON r.teacher_id = s.teacher_id
 WHERE s.tier = 'VERIFIED'
   AND s.scored_at > NOW() - INTERVAL '15 min'
 LIMIT 30;
```

### Red flags

| Pattern | What it means |
|---|---|
| Every validator returns `unknown` | `.env` is missing keys; check errors in runs. |
| 100% `VERIFIED` | Something is rubber-stamping; inspect evidence snippets. |
| LinkedIn always throws | Anti-scraping escalation; check if Chromium is getting blocked. |
| Tier distribution 100% `STALE_SUSPECT` | Either validators aren't confirming, OR scoring is broken. Check `teacher_validation_runs` first. |

## Validator-level isolation

When debugging a single validator, don't run the orchestrator. Import directly:

```ts
// scripts/debug_one_validator.ts
import "dotenv/config";
import { LinkedInValidator } from "../src/validators/linkedin.ts";
// or StateLicenseValidator, AthleticsValidator, WaybackValidator, etc.

const v = new LinkedInValidator();
const r = await v.validate({
  hs_id: 1474,
  school_name: "Amundsen High School",
  school_state: "IL",
  school_city: "Chicago",
  teacher_first: "Jane",
  teacher_last: "Smith",
});
console.log(JSON.stringify(r, null, 2));
```

Run: `npx tsx scripts/debug_one_validator.ts`

This uses real Chromium + real LLM. Budget ~$0.05 + 30s per invocation.

## Known-good test teachers

When adding a validator or debugging, use teachers we've already verified by hand. Keep a small list:

```ts
// scripts/fixtures/known_teachers.ts
export const KNOWN_TEACHERS = [
  // Active LinkedIn profile, recent athletics mentions
  { hs_id: 1474, school_name: "Amundsen High School", school_state: "IL",
    school_city: "Chicago", teacher_first: "…", teacher_last: "…" },
  // Clear state-license record (CA — known good state)
  { hs_id: …, school_name: "…", school_state: "CA", school_city: "…",
    teacher_first: "…", teacher_last: "…" },
  // Intentionally bad: retired teacher still on staff page
  { hs_id: …, school_state: "TX", …, teacher_first: "Retired", teacher_last: "Stale" },
];
```

Populate this file with teachers Dhamari has personally verified. It doubles as a regression set.

## Integration tests

None currently. `tsx src/index.ts --sample 20` is the integration test. If we ever add formal integration tests:

- They run against external DB (no mocks).
- They require `.env` and burn real API credits.
- They're not part of pre-commit — only pre-release.

## What CAN have unit tests

Pure logic. Right now that's just `src/orchestrator/scoring.ts::aggregate()`. If you add more pure helpers, unit-test them with vitest.

```ts
// test/scoring.spec.ts
import { describe, it, expect } from "vitest";
import { aggregate } from "../src/orchestrator/scoring.ts";

describe("aggregate", () => {
  it("returns VERIFIED for 3+ confirmations", () => {
    const r = aggregate(teacherFixture, [
      confirm("linkedin"), confirm("serper"), confirm("wayback"),
    ]);
    expect(r.tier).toBe("VERIFIED");
  });

  it("returns STALE_SUSPECT when ≥2 contradictions even with confirmations", () => {
    const r = aggregate(teacherFixture, [
      confirm("linkedin"),
      contradict("apollo"), contradict("state_license"),
    ]);
    expect(r.tier).toBe("STALE_SUSPECT");
  });
});
```

Vitest isn't in `package.json` yet — add only when there's a concrete reason (new scoring rule with edge cases).

## Don'ts

- **Don't mock the browser.** Stagehand + Chromium, period.
- **Don't mock the external DB** for validator tests. Use real rows from `extracted_teachers`.
- **Don't write large snapshot tests** for LLM output. Outputs drift across model versions; snapshots become maintenance burden.
- **Don't test validators in isolation with made-up teachers.** Use known-good fixtures.

## Race conditions

Orchestrator is intentionally single-threaded per worker. Concurrency comes from the worker pool. If you see a race, it's probably:

1. Two workers claimed the same teacher. Fix: the `fetchTeachers()` query left-joins on `_scores` — if you see duplicates, a previous run crashed mid-write. Rerun; the upsert handles it.
2. Multiple Stagehand instances sharing a Chromium context. Fix: every validator creates its own Stagehand instance. Never reuse across validators or teachers.

## Cost control during testing

| Command | Approx cost | When to run |
|---|---|---|
| `--sample 5` | $1 | After any validator change |
| `--sample 20` | $4 | Before a PR |
| `--sample 500` | $40 | Before a full run |
| `--all` on 300k teachers | ~$20k+ | Only with written approval |
