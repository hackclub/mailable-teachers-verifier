# TypeScript Patterns

This repo's equivalent of coder's `GO.md` — opinionated TS patterns and gotchas for this codebase specifically.

## Module system

ESM, via `"type": "module"` in `package.json`. This has concrete consequences.

### Relative imports must include `.js`

```ts
// correct
import { aggregate } from "./scoring.js";
import { LinkedInValidator } from "../validators/linkedin.js";

// wrong — TS compiles fine, Node runtime crashes
import { aggregate } from "./scoring";
```

The `.js` suffix is required even though the file is `.ts`. Don't argue with it; this is how NodeNext/Bundler resolution works in ESM.

### Top-level `await` is fine

```ts
await pool.query(`SELECT 1`);
```

We target Node 20+ — top-level await is supported.

### No `require()`, no `__dirname`

Use `import.meta.url` if you need the current file's path:

```ts
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
const __dirname = dirname(fileURLToPath(import.meta.url));
```

## Strict mode

`tsconfig.json` has:

- `strict: true`
- `noUnusedLocals: true`
- `noUnusedParameters: true`
- `noFallthroughCasesInSwitch: true`

All must stay on. If you're tempted to turn one off, you've found a real bug.

## `any` is banned in public APIs

- Validator inputs: `TeacherRef`
- Validator outputs: `ValidatorResult`
- DB results: typed via the generic on `query<T>()`

Internal one-liners where casting is unavoidable — OK, isolated:

```ts
// Stagehand's type for modelName isn't exported; cast at the boundary.
modelName: (process.env.VERIFIER_MODEL ?? "claude-sonnet-4-6") as any,
```

## Zod for external boundaries

Every LLM extraction, every API response, every DB row-to-type conversion uses Zod or an explicit interface. No parsing untyped JSON and hoping.

```ts
const ExtractionSchema = z.object({
  current_company: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});
const extracted = await page.extract({ instruction: "...", schema: ExtractionSchema });
```

If the LLM returns something that doesn't match the schema, Stagehand throws — caught in the validator's try/catch → returns `verdict: "unknown"`. That's the correct behavior.

## Async patterns

### Always `await` — never fire-and-forget Promises

```ts
// wrong — run's error swallowed, audit trail broken
persistRun(teacherId, result);

// right
await persistRun(teacherId, result);
```

### `Promise.all` for parallel validators, sequential persists

```ts
const results = await Promise.all(validators.map(v => v.validate(t)));
for (const r of results) await persistRun(teacherId, r);
```

Run persistence is sequential on purpose — sharing one pg connection with parallel writers creates contention, and the latency is irrelevant after a 30s browser run.

### `AbortSignal.timeout()` on every fetch

```ts
const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
```

Without this, a hung HTTP response will block the validator indefinitely.

## Error handling

### Validators return errors, never throw

```ts
try {
  // ... real logic ...
  return { validator: "x", verdict: "confirmed", ... };
} catch (e: any) {
  return {
    validator: "x",
    verdict: "unknown",
    source_url: null,
    evidence_snippet: null,
    confidence: 0,
    duration_ms: Date.now() - t0,
    error: `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}`,
  };
}
```

`duration_ms` is always set. `error` is truncated to 200 chars so it fits in audit logs.

### Orchestrator catches per-validator throws defensively

```ts
validators.map((v) =>
  v.validate(t).catch((e): ValidatorResult => ({
    validator: v.name as any,
    verdict: "unknown",
    error: `orchestrator:${String(e?.message ?? e).slice(0, 200)}`,
    // ... stub out the rest ...
  })),
);
```

A broken validator must not take down the whole batch.

## Naming

### Validator classes

`<Source>Validator`:

- `LinkedInValidator`
- `StateLicenseValidator`
- `SerperValidator`

### Validator `.name` string

Lowercase `snake_case`:

- `"linkedin"`
- `"state_license"`
- `"serper"`

This string appears in DB rows, in logs, and in Metabase queries. Don't change it casually.

### DB column accessors

Match the DB name exactly. `first_name`, not `firstName`. `hs_id`, not `schoolId`.

## Writing comments

Explain WHY. Good naming obsoletes descriptive comments. Comments for:

- Non-obvious decisions ("Use Sonnet not Haiku because layout drift")
- Edge cases / specific-bug workarounds
- Constraints from external services

Example:

```ts
// Google is the entry point (not LinkedIn's own search) because LinkedIn's
// logged-out search is heavily gated; Google indexes public profile previews.
await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
```

Not:

```ts
// Go to Google
await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
```

## No emdash, no endash

Per the coder convention we're following. Use commas, semicolons, or periods. Restructure the sentence if needed.

```ts
// good
// This is slow. We should cache it.

// bad — unicode emdash in code
// This is slow — we should cache it.
```

## Avoid unnecessary changes

When fixing a bug or adding a feature, don't refactor neighboring code. Don't reword existing comments unless the change is motivated by your task. Reviewers have finite attention.

## Imports order

1. Node built-ins (`node:*`)
2. External deps (`@anthropic-ai/sdk`, `pg`, `zod`)
3. Internal types (`../types.js`)
4. Internal modules (`./linkedin.js`, `../db/client.js`)

Blank line between groups. Prettier enforces this if configured.

## Date math

Use `Date` directly for simple math, `AbortSignal.timeout(ms)` for request budgets. Don't pull in `date-fns` or `dayjs` unless there's a concrete reason.

```ts
const ts = new Date(Date.now() - daysAgo * 24 * 3600 * 1000);
```
