# Docs Style Guide

Rules for writing markdown in this repo. Applies to `README.md`, `AGENTS.md`, `.claude/docs/*.md`, and any future `docs/` content.

## Tone

- Direct. State the rule; explain why if non-obvious.
- Second person ("You must…") for rules aimed at the reader.
- Third person for describing what the code does.
- Short sentences. Short paragraphs.

## Structure

### Every doc opens with a one-sentence purpose

The first line of the file answers "why am I reading this?"

```markdown
# Testing

## Philosophy

**No unit tests for validators.**
```

Not:

```markdown
# Testing

In this document we will explore several approaches to testing…
```

### Use headings as navigation

- `#` — document title, once.
- `##` — major section.
- `###` — subsection.
- `####` and deeper — rare; usually means the section should be split.

### Tables beat paragraphs for lookups

When content is "X → Y → Z" for several X's, use a table:

```markdown
| Validator | Cost | Authoritative? |
|---|---|---|
| LinkedIn | $0.02–0.05 | Very high |
| Serper | $0.003 | Medium |
```

Not a bulleted list of sentences.

## Formatting

### Code blocks

- Always tag with a language: ` ```ts`, ` ```sql`, ` ```sh`.
- Prefer runnable examples.
- Never include stale commands — if an example has drifted from current CLI, update it.

```ts
const r = await v.validate(teacher);    // correct
```

### Inline code

Use backticks for:

- File paths: `src/validators/linkedin.ts`
- Type names: `ValidatorResult`
- Commands inline: `npm run migrate`
- API names: `aggregate()`, `fetchTeachers()`

### Command tables

When documenting commands, use a 3-column table: task, command, note.

```markdown
| Task | Command | Notes |
|---|---|---|
| Install | `npm install` | Also runs `playwright install chromium` |
```

## No emoji, no emdash, no endash

Per the coder/coder convention we're inheriting from.

- No emoji (⚠️, ✅, 🚀, etc.) anywhere.
- No emdash (`—`, U+2014).
- No endash (`–`, U+2013).
- No ` -- ` as punctuation.

Use commas, semicolons, or periods. Restructure the sentence if needed.

```markdown
good: This is slow. We should cache it.
good: This is slow, so we should cache it.
bad:  This is slow — we should cache it.
bad:  ⚠️ This is slow
```

If you need to call out a warning, use bold prose:

```markdown
**Don't skip this step.** Migrations are idempotent on purpose.
```

## Rules for rules

When writing a rule document (like `AGENTS.md`):

- State the rule in the imperative.
- Follow with a one-sentence rationale if non-obvious.
- End with an example (good and bad) if the rule has edge cases.

```markdown
### Validators return errors, never throw

Any unhandled throw inside a validator takes down the whole batch.

```ts
// good — returns ValidatorResult with verdict="unknown"
try { … } catch (e) { return { ..., verdict: "unknown", error: String(e) }; }

// bad — crashes the orchestrator worker
const r = await page.extract(...);
```
```

## Line length

- Plain prose: wrap at 80–100 chars, natural word boundaries.
- Tables: whatever fits.
- Code blocks: whatever the language normally uses (80 for most).

Don't put one sentence per line. Paragraphs are paragraphs.

## References to other docs

Use relative paths or `@`-imports.

```markdown
See `.claude/docs/VALIDATORS.md`.
```

For the main `AGENTS.md`'s auto-imports:

```markdown
@.claude/docs/VALIDATORS.md
```

## Changelog-style updates

For docs that frequently evolve (like `TROUBLESHOOTING.md`), add new entries chronologically at the bottom. Don't alphabetize.

## Explaining WHY vs WHAT

Good docs explain WHY something is the way it is. Code explains WHAT.

```markdown
good: We use Google as the entry point because LinkedIn's logged-out search is gated.
bad:  The code opens google.com/search?q=...
```

If a sentence could be replaced by "look at the code," delete it.

## Screenshots and diagrams

- Screenshots: only when the UI matters (e.g. "the state license form looks like this"). Check into `.claude/docs/images/` with a clear filename.
- ASCII diagrams: preferred over binary images for architecture. They diff cleanly in git.

```
┌────────────┐
│ scraper    │
└──────┬─────┘
       ▼
┌─────────────────┐
│ extracted_      │
│ teachers        │
└─────────────────┘
```

## Audit checklist before merging docs

- [ ] Opens with a one-sentence purpose.
- [ ] No emoji, emdash, endash.
- [ ] Code examples are runnable (or clearly marked as partial).
- [ ] Links to other docs use relative paths.
- [ ] Rules have rationales.
- [ ] Tables where appropriate.
- [ ] Spellchecked.
