# Database

## Single canonical DB

Everything runs against the external Postgres at `b.selfhosted.hackclub.com:3492`, database `postgres`. Connection URL lives in `.env` as `DATABASE_URL`.

**This is shared with the Python scraper.** Some tables are owned by this repo, some by the scraper. Respect the boundary.

## Ownership boundary

| Table | Owner | We can DROP/ALTER? |
|---|---|---|
| `public.high_schools` | Scraper | NO — source of truth |
| `public.staff_urls` | Scraper | NO |
| `public.staff_scrape_targets` | Scraper | NO (it's rebuilt there) |
| `public.staff_page_freshness` | Scraper | NO |
| `public.extracted_teachers` | Scraper (Daamin populates) | NO |
| `public.teacher_validation_runs` | **This repo** | Yes |
| `public.teacher_validation_scores` | **This repo** | Yes |

Never issue `DROP TABLE` or `TRUNCATE` against a row we don't own, from this repo, even in dev.

## Schema

Our three tables. Migration file: `migrations/001_teacher_validation.sql`.

### `public.extracted_teachers`

Input from Daamin's scraper. Structure:

```sql
CREATE TABLE public.extracted_teachers (
  teacher_id   bigserial PRIMARY KEY,
  hs_id        integer NOT NULL REFERENCES public.high_schools(id) ON DELETE CASCADE,
  first_name   text NOT NULL,
  last_name    text NOT NULL,
  title        text,
  source_url   text,
  extracted_at timestamptz DEFAULT NOW(),
  UNIQUE (hs_id, first_name, last_name)
);
```

Notes:

- `UNIQUE(hs_id, first_name, last_name)` — duplicate names within a school should be impossible. If Daamin's extractor returns duplicates (e.g. "John Smith" and "John Smith Jr"), he resolves; we insert both only if the last-names differ.
- `source_url` is the specific staff page URL where the name appeared. Useful for the wayback validator.

### `public.teacher_validation_runs`

Append-only audit trail. One row per (teacher, validator) attempt.

```sql
CREATE TABLE public.teacher_validation_runs (
  run_id            bigserial PRIMARY KEY,
  teacher_id        bigint NOT NULL REFERENCES public.extracted_teachers(teacher_id) ON DELETE CASCADE,
  validator         text NOT NULL,
  verdict           text NOT NULL,     -- confirmed | contradicted | unknown
  source_url        text,
  evidence_snippet  text,
  confidence        numeric(4,3),      -- 0.000–1.000
  model_used        text,
  cost_usd          numeric(8,4),
  duration_ms       integer,
  error             text,
  run_at            timestamptz DEFAULT NOW()
);
```

**Append-only.** Never `UPDATE` a runs row. If a validator is re-run, insert a new row. The latest row per (teacher_id, validator) is what matters.

### `public.teacher_validation_scores`

Rolled-up tier per teacher. One row per teacher.

```sql
CREATE TABLE public.teacher_validation_scores (
  teacher_id        bigint PRIMARY KEY REFERENCES public.extracted_teachers(teacher_id) ON DELETE CASCADE,
  tier              text NOT NULL,    -- VERIFIED | LIKELY | WEAK | STALE_SUSPECT
  confirmations     integer NOT NULL,
  contradictions    integer NOT NULL,
  unknowns          integer NOT NULL,
  total_cost_usd    numeric(8,4),
  total_duration_ms integer,
  scored_at         timestamptz DEFAULT NOW()
);
```

**Upsert.** Use `INSERT … ON CONFLICT (teacher_id) DO UPDATE`. The `scored_at` timestamp bumps each re-score.

## Indexes

Already in the migration:

```sql
CREATE INDEX idx_ext_teachers_hs       ON public.extracted_teachers (hs_id);
CREATE INDEX idx_tvr_teacher           ON public.teacher_validation_runs (teacher_id);
CREATE INDEX idx_tvr_validator         ON public.teacher_validation_runs (validator);
CREATE INDEX idx_tvr_verdict           ON public.teacher_validation_runs (verdict);
CREATE INDEX idx_tvs_tier              ON public.teacher_validation_scores (tier);
```

Don't add indexes without an obvious query-pattern justification. We can add more after we see the Metabase dashboard's actual queries.

## Migration workflow

1. Add a new file to `migrations/` with a numeric prefix that sorts after all existing files:

   ```
   migrations/
   ├── 001_teacher_validation.sql
   └── 002_add_freshness_cross_ref.sql   ← new
   ```

2. Write **idempotent DDL**. Every statement in the file must be safe to re-run:

   ```sql
   CREATE TABLE IF NOT EXISTS …
   ALTER TABLE … ADD COLUMN IF NOT EXISTS …
   CREATE INDEX IF NOT EXISTS idx_x ON y (z)
   ```

3. `npm run migrate` — runs every file in alphabetical order.

4. Verify: `psql $DATABASE_URL -c '\d public.new_table'`

5. Commit migration + related code changes together.

There is no down-migration or rollback. If you need to undo, write a new migration.

## Read queries — convention

### Teacher fetch (input to orchestrator)

```sql
SELECT e.teacher_id, e.hs_id,
       h.name  AS school_name,
       h.state AS school_state,
       h.city  AS school_city,
       e.first_name, e.last_name, e.title,
       t.primary_url AS staff_url
  FROM public.extracted_teachers e
  JOIN public.high_schools h       ON h.id = e.hs_id
  LEFT JOIN public.staff_scrape_targets t ON t.hs_id = e.hs_id
  LEFT JOIN public.teacher_validation_scores s ON s.teacher_id = e.teacher_id
 WHERE s.teacher_id IS NULL   -- never validated
 ORDER BY e.teacher_id
 LIMIT $1;
```

The LEFT JOIN on `_scores` skips already-scored teachers. Re-scoring is explicit (delete the scores row, then re-run).

### Re-scoring one teacher

```sql
-- force re-score by deleting the current score
DELETE FROM public.teacher_validation_scores WHERE teacher_id = $1;
-- runs row history stays intact
```

Then the next orchestrator run picks them up.

### Boss-facing tier query

```sql
SELECT tier,
       COUNT(*) AS teachers,
       ROUND(100.0 * COUNT(*) / SUM(COUNT(*)) OVER (), 1) AS pct
  FROM public.teacher_validation_scores
 GROUP BY tier
 ORDER BY
   CASE tier WHEN 'VERIFIED' THEN 1
             WHEN 'LIKELY'   THEN 2
             WHEN 'WEAK'     THEN 3
             ELSE 4 END;
```

## Connection pool

`src/db/client.ts`:

```ts
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
});
```

- `max: 10` — enough for the 3-worker concurrency with room to spare.
- `idleTimeoutMillis: 30_000` — connections close after 30s idle to avoid keeping the external DB saturated.
- Every query goes through the shared `query<T>()` helper. No ad-hoc `new Pool()` instances.

## Don'ts

- **Don't `DROP` or `TRUNCATE` a table we don't own.**
- **Don't add a migration that modifies `extracted_teachers` structure.** Coordinate with Dhamari; the scraper writes there.
- **Don't UPDATE `teacher_validation_runs` rows.** Append-only.
- **Don't open a second pg pool.** Use the shared `pool` from `src/db/client.ts`.
- **Don't write raw SQL in validator files.** Validators are pure; all persistence lives in `src/orchestrator/runner.ts`.
