# PR Style Guide

## Title

`type(scope): message` — same as commit format. Keep under 72 characters.

### Types

| Type | When |
|---|---|
| `feat` | New capability (new validator, new CLI flag, new scoring rule) |
| `fix` | Bug fix |
| `refactor` | Internal restructure, no behavior change |
| `perf` | Performance improvement |
| `docs` | Documentation only |
| `test` | Adds or modifies tests |
| `chore` | Tooling, deps, CI |
| `style` | Formatting, whitespace |

### Scope

A real path in the repo that contains every changed file. Omit scope for cross-cutting changes.

Examples:

- `feat(src/validators): add school athletics validator`
- `fix(src/orchestrator): close Stagehand in catch branch`
- `refactor(src/db): extract query<T>() helper`
- `docs(.claude/docs): add VALIDATORS.md`
- `chore(deps): bump stagehand to 2.1.0`

Not OK:

- `add athletics validator` — no type
- `feat: lots of changes` — no scope on a feature touching multiple dirs
- `feat(new stuff): …` — scope must be a real path

## Body

Every PR body has three sections:

```markdown
## What

One paragraph: what changed, in plain language.

## Why

One paragraph: what problem this solves, or what boss-ask this answers.

## Test plan

- [ ] `npm run typecheck` passes
- [ ] `npx tsx src/index.ts --sample 20` run, eyeballed 5 evidence snippets
- [ ] (if validator change) tested against 3 known-good fixture teachers
- [ ] (if DB change) migration runs clean on empty + populated DB
```

### What section

- Start with a verb: "Adds", "Fixes", "Refactors".
- Name the files or modules touched.
- Link to the issue/ticket if there is one.

### Why section

- Answer "why not leave it alone?"
- If this enables or blocks something downstream, say so.
- If there's a cost/benefit tradeoff (e.g. "$0.05 per teacher for 5% higher confidence"), state the tradeoff.

### Test plan

- Checkboxes the reviewer can tick to reproduce.
- Always include `npm run typecheck`.
- For validator changes, always include a smoke test.
- For DB changes, always include a migration test.

## Size

### Small PRs

- Preferred.
- Fewer than 300 lines changed.
- One logical change.
- Reviewable in under 15 min.

### Medium PRs

- 300–800 lines.
- Justify the size in the "Why" section.
- Split if any reviewable chunk is independent.

### Large PRs

- Over 800 lines.
- Usually a mistake. Split.
- If truly inseparable (e.g. big scoring rewrite touches every validator), split into a stack: base PR + follow-ups.

## Review expectations

### What reviewers check

- Types: no `any` in public APIs.
- Error handling: validators return `unknown`, don't throw.
- Stagehand lifecycle: `finally` closes the browser.
- DB: migrations are idempotent; no `DROP` on unowned tables.
- Smoke test: was it actually run? evidence in the PR body.
- AGENTS.md rules followed (model choice, imports, emoji, etc.)

### Response to reviewers

- Address every comment. If you disagree, explain why — don't silently skip.
- Don't force-push during review — it loses the inline comment thread. Add new commits, squash on merge.

## Merge

- Squash and merge by default. The commit message becomes the PR title.
- Rebase-merge only when the PR's commit history is the whole point (e.g. a curated series of refactors).
- Never merge without a green typecheck.

## Example good PR

```
feat(src/validators): add school athletics validator

## What

Adds `AthleticsValidator` that searches Google for coach/athletics mentions
of a teacher at their school and confirms via the school's athletics
subdomain. Registered in `runner.ts::makeValidators()`.

## Why

Athletics rosters update every season — fresher than general staff pages.
Catches coaches (who are almost always teachers), which improves recall on
VERIFIED tier by an estimated 8–12%.

## Test plan

- [x] `npm run typecheck` passes
- [x] `npx tsx src/index.ts --sample 20` — 4 of 20 teachers got an athletics
      confirmation; evidence URLs check out
- [x] Tested with 3 known coaches (Amundsen, Lincoln, Roosevelt) — all 3
      returned `confirmed` with correct source URLs
- [x] Tested with a non-athletic teacher — returned `unknown`, no false positive
```

## Example bad PR

```
Title: "updates"
Body: "Some changes to validators"
```

Rejected on arrival.
