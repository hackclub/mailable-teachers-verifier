-- One row per teacher Daamin extracts. Populated by the scraper handoff.
CREATE TABLE IF NOT EXISTS public.extracted_teachers (
  teacher_id       bigserial PRIMARY KEY,
  hs_id            integer NOT NULL REFERENCES public.high_schools(id) ON DELETE CASCADE,
  first_name       text NOT NULL,
  last_name        text NOT NULL,
  title            text,
  source_url       text,
  extracted_at     timestamptz DEFAULT NOW(),
  UNIQUE (hs_id, first_name, last_name)
);
CREATE INDEX IF NOT EXISTS idx_ext_teachers_hs ON public.extracted_teachers (hs_id);

-- One row per (teacher, validator) attempt. Full audit trail.
CREATE TABLE IF NOT EXISTS public.teacher_validation_runs (
  run_id            bigserial PRIMARY KEY,
  teacher_id        bigint NOT NULL REFERENCES public.extracted_teachers(teacher_id) ON DELETE CASCADE,
  validator         text NOT NULL,    -- linkedin | state_license | athletics | wayback | serper | apollo
  verdict           text NOT NULL,    -- confirmed | contradicted | unknown
  source_url        text,
  evidence_snippet  text,
  confidence        numeric(4,3),     -- 0.000–1.000
  model_used        text,
  cost_usd          numeric(8,4),
  duration_ms       integer,
  error             text,
  run_at            timestamptz DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tvr_teacher    ON public.teacher_validation_runs (teacher_id);
CREATE INDEX IF NOT EXISTS idx_tvr_validator  ON public.teacher_validation_runs (validator);
CREATE INDEX IF NOT EXISTS idx_tvr_verdict    ON public.teacher_validation_runs (verdict);

-- Rolled-up score per teacher. One row per teacher, updated after each run.
CREATE TABLE IF NOT EXISTS public.teacher_validation_scores (
  teacher_id        bigint PRIMARY KEY REFERENCES public.extracted_teachers(teacher_id) ON DELETE CASCADE,
  tier              text NOT NULL,         -- VERIFIED | LIKELY | WEAK | STALE_SUSPECT
  confirmations     integer NOT NULL,
  contradictions    integer NOT NULL,
  unknowns          integer NOT NULL,
  total_cost_usd    numeric(8,4),
  total_duration_ms integer,
  scored_at         timestamptz DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tvs_tier ON public.teacher_validation_scores (tier);
