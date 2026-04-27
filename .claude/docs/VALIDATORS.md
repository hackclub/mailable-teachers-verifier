# Validators

This repo's equivalent of coder's `OAUTH2.md` — the core domain-specific guide. Read this before writing or modifying a validator.

## What a validator is

A validator takes one `(school, teacher)` tuple and returns one `{verdict, confidence, source_url, evidence_snippet}` tuple. It's a pure question-answerer: does this teacher currently work at this school, according to the source I know how to check?

```ts
interface Validator {
  name: string;
  validate(t: TeacherRef): Promise<ValidatorResult>;
}
```

A validator MUST:

- Return within its own budget (12–30s). Use `AbortSignal.timeout()` for fetches, Stagehand's default nav timeouts for browser actions.
- Return `verdict: "unknown"` when it can't judge. **Never throw.** Wrap all external calls in try/catch.
- Set `confidence` honestly — 0 if no signal, 0.3–0.5 for weak, 0.6–0.8 for strong, 0.9+ only for authoritative.
- Close any Stagehand instance in a `finally` block — otherwise a crash leaks Chromium.

## Verdict semantics

| Verdict | Meaning |
|---|---|
| `confirmed` | I saw this teacher named at this school on my source. |
| `contradicted` | I saw this teacher named but at a **different** school. |
| `unknown` | My source didn't have a signal (not found, errored, rate-limited, etc.). |

`contradicted` is a strong negative — it says "this person is real, but not here." The scoring function weights contradictions heavily:

```
contradictions >= 2  →  STALE_SUSPECT (even if there are also confirmations)
```

Don't return `contradicted` lightly. If the source doesn't have the teacher at all, that's `unknown`, not `contradicted`.

## The six validators

### 1. LinkedIn

File: `src/validators/linkedin.ts`. Tool: Stagehand + Claude Sonnet 4.6.

**Strategy:** Google search for `"First Last" site:linkedin.com/in "<school>"`, click the first result, extract name + current role + current employer via Zod. Fuzzy-match the employer string against the expected school name.

**Why Google as the entry point:** LinkedIn's logged-out search is heavily gated. Google indexes public profile previews, and we can let Stagehand click into them.

**Expected behavior:**

- Profile found + employer matches → `confirmed`, `confidence` from the LLM
- Profile found + employer is a different school → `contradicted`
- Login wall, no result, or nothing extractable → `unknown`

**Failure modes you should NOT fix:**

- "LinkedIn showed a login wall" — this is expected for ~30% of queries; return `unknown`.
- "LLM returned low confidence on someone with the same name at a different company" — return `contradicted`; that's the signal.

### 2. State License

File: `src/validators/stateLicense.ts`. Tool: Stagehand + Claude Sonnet 4.6, per-state dispatcher.

**Covered states (via `DISPATCH` map):** CA, TX, NY, FL, PA, IL, OH, GA, NC, MI. Roughly 60% of US K-12 enrollment.

**Strategy:** Each state's public teacher-credential lookup has a different URL and different form. The dispatcher maps state → `{url, prompt}`. Stagehand navigates the form based on the prompt; the LLM extracts license status + any current employer via Zod.

**Authoritative signal.** State DBs are the most trustworthy source we have for "is this person a teacher at all?"

**Adding a new state:**

1. Find the state's public educator lookup URL.
2. Add an entry to the `DISPATCH` map with a short prompt describing the form.
3. Smoke-test with 5 known teachers from that state.
4. Update the README's "covered states" list.

**Expected behavior:**

- State not in dispatch → `unknown` with `error: "state XX not in dispatch table"`.
- License found + active → `confirmed`
- License found + inactive/expired → `contradicted` (they're not currently teaching)
- Nothing found → `unknown`

### 3. Athletics

File: `src/validators/athletics.ts`. Tool: Stagehand + Claude Sonnet 4.6.

**Premise:** Coaches at US public high schools are almost always teachers at the same school. Athletics rosters update every season — fresher signal than general staff pages.

**Strategy:** Google `"First Last" "<school>" (coach OR athletics OR roster)`, click the top hit on the school's athletics subdomain or a state athletic association site, extract coach record.

**Expected behavior:**

- Found on page as coach → `confirmed`
- Otherwise → `unknown`

Never returns `contradicted` — absence of coaching role doesn't mean they don't teach.

### 4. Wayback

File: `src/validators/wayback.ts`. Tool: scripted archive.org CDX API.

**Strategy:** Fetch the school's staff URL from the Wayback Machine at t-365d and t-730d. If the teacher's name appears in any snapshot, they've been at the school for multiple years.

**Costs nothing.** No LLM, no paid API.

**Expected behavior:**

- Name found in any snapshot → `confirmed`, `confidence: 0.8`
- No archived snapshot OR name absent → `unknown`

Never returns `contradicted` — Wayback absence isn't evidence.

**Known limitation:** if the staff URL wasn't archived, we return `unknown`. Future enhancement could check the homepage and follow to staff, but the juice isn't worth the complexity.

### 5. Serper

File: `src/validators/serper.ts`. Tool: serper.dev Google search API.

**Strategy:** `"First Last" "<school>" -inurl:linkedin` (LinkedIn has its own validator). Parse the top 10 organic results; if any snippet contains both the full name AND multiple school-name tokens, that's a confirmation.

**Expected behavior:**

- Hit with both name + ≥2 school tokens in same snippet → `confirmed`, `confidence: 0.65`
- Nothing matches → `unknown`
- `SERPER_API_KEY` missing → `unknown` with explanatory error

### 6. Apollo

File: `src/validators/apollo.ts`. Tool: Apollo.io `people/match` REST endpoint.

**Strategy:** Match by name + organization name. Apollo returns the best candidate with current employer.

**Expected behavior:**

- Match + org name contains school name (or shares tokens) → `confirmed`
- Match + org is a different school → `contradicted`
- No match → `unknown`

## Cost accounting

Each validator's `cost_usd` should be set when possible. For Stagehand validators, Claude Sonnet Input ~$3/Mtok, Output ~$15/Mtok. Typical browser task: 3–8 LLM calls totalling ~4k input + ~1k output tokens → ~$0.027 / teacher.

For now we don't track token counts precisely — leave `cost_usd: null` and budget by validator type (see `ARCHITECTURE.md` table).

## When to add a new validator

- You have a NEW independent source (not a different UI on top of the same underlying data).
- The source can answer "is this teacher at this school" within the per-validator budget.
- The source's false-positive rate is low enough that `confirmed` can be trusted.

Ideas that have come up and been rejected:

- **Facebook / Instagram** — too many false matches on common names.
- **Ratemyteachers.com** — often stale, low coverage.
- **Zillow** (checking home address) — creepy, no consent, not our business.

## When to change scoring

Don't fork logic into validators. Change `src/orchestrator/scoring.ts::aggregate()`.

Considerations:

- Weighting LinkedIn higher than Serper is legit (different source authority).
- Requiring ≥1 authoritative confirmation for `VERIFIED` is legit.
- Adding a `REJECTED` tier for ≥3 contradictions is legit.

All of the above need Dhamari's sign-off before landing — scoring changes the output tier distribution, which affects the boss deliverable.
