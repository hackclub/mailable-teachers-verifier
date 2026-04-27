import { query } from "../db/client.js";
import type { AggregatedScore, TeacherRef, ValidatorResult } from "../types.js";
import type { Validator } from "../validators/types.js";
import { LinkedInValidator } from "../validators/linkedin.ts";
import { StateLicenseValidator } from "../validators/stateLicense.ts";
import { AthleticsValidator } from "../validators/athletics.ts";
import { WaybackValidator } from "../validators/wayback.ts";
import { SerperValidator } from "../validators/serper.ts";
import { ApolloValidator } from "../validators/apollo.ts";
import { aggregate } from "./scoring.js";

function makeValidators(): Validator[] {
  // Cheap scripted validators first (Wayback, Serper, Apollo), then the
  // browser-driven ones. The runner fires them all in parallel per teacher.
  return [
    new WaybackValidator(),
    new SerperValidator(),
    new ApolloValidator(),
    new LinkedInValidator(),
    new StateLicenseValidator(),
    new AthleticsValidator(),
  ];
}

async function fetchTeachers(limit: number): Promise<TeacherRef[]> {
  const rows = await query<any>(
    `
    SELECT e.teacher_id, e.hs_id, h.name AS school_name, h.state AS school_state,
           h.city AS school_city, e.first_name, e.last_name, e.title,
           t.primary_url AS staff_url
      FROM public.extracted_teachers e
      JOIN public.high_schools h ON h.id = e.hs_id
      LEFT JOIN public.staff_scrape_targets t ON t.hs_id = e.hs_id
      LEFT JOIN public.teacher_validation_scores s ON s.teacher_id = e.teacher_id
     WHERE s.teacher_id IS NULL
     ORDER BY e.teacher_id
     LIMIT $1
  `,
    [limit],
  );
  return rows.map((r) => ({
    hs_id: r.hs_id,
    school_name: r.school_name,
    school_state: r.school_state,
    school_city: r.school_city,
    teacher_first: r.first_name,
    teacher_last: r.last_name,
    teacher_title: r.title,
    // Extra fields the wayback validator needs; attached out-of-band so we
    // don't change TeacherRef's public shape.
    ...({ teacher_id: r.teacher_id, staff_url: r.staff_url } as any),
  }));
}

async function persistRun(teacherId: number, r: ValidatorResult): Promise<void> {
  await query(
    `
    INSERT INTO public.teacher_validation_runs
      (teacher_id, validator, verdict, source_url, evidence_snippet,
       confidence, model_used, cost_usd, duration_ms, error)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
  `,
    [
      teacherId,
      r.validator,
      r.verdict,
      r.source_url,
      r.evidence_snippet,
      r.confidence,
      r.model_used,
      r.cost_usd ?? null,
      r.duration_ms,
      r.error ?? null,
    ],
  );
}

async function persistScore(teacherId: number, s: AggregatedScore): Promise<void> {
  await query(
    `
    INSERT INTO public.teacher_validation_scores
      (teacher_id, tier, confirmations, contradictions, unknowns,
       total_cost_usd, total_duration_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (teacher_id) DO UPDATE SET
      tier=EXCLUDED.tier,
      confirmations=EXCLUDED.confirmations,
      contradictions=EXCLUDED.contradictions,
      unknowns=EXCLUDED.unknowns,
      total_cost_usd=EXCLUDED.total_cost_usd,
      total_duration_ms=EXCLUDED.total_duration_ms,
      scored_at=NOW()
  `,
    [
      teacherId,
      s.tier,
      s.confirmations,
      s.contradictions,
      s.unknowns,
      s.total_cost_usd,
      s.total_duration_ms,
    ],
  );
}

export async function runBatch(limit: number): Promise<void> {
  const teachers = await fetchTeachers(limit);
  console.log(`teacher-verifier: ${teachers.length} teachers pending validation`);
  if (teachers.length === 0) return;

  const validators = makeValidators();
  const concurrency = Number(process.env.MAX_CONCURRENT_BROWSERS ?? 3);

  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= teachers.length) return;
      const t = teachers[i];
      const teacherId = (t as any).teacher_id as number;

      const results = await Promise.all(
        validators.map((v) =>
          v.validate(t).catch(
            (e): ValidatorResult => ({
              validator: v.name as any,
              verdict: "unknown",
              source_url: null,
              evidence_snippet: null,
              confidence: 0,
              duration_ms: 0,
              error: `orchestrator:${String(e?.message ?? e).slice(0, 200)}`,
            }),
          ),
        ),
      );

      for (const r of results) await persistRun(teacherId, r);
      const score = aggregate(t, results);
      await persistScore(teacherId, score);

      console.log(
        `  [${i + 1}/${teachers.length}] ${t.teacher_first} ${t.teacher_last} @ ` +
          `${t.school_name} → ${score.tier} ` +
          `(c=${score.confirmations} x=${score.contradictions} ?=${score.unknowns})`,
      );
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  console.log("teacher-verifier: batch complete");
}
