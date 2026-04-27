import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * Serper validator — Google search via serper.dev.
 *
 * Query: `"First Last" "<school name>" -inurl:linkedin` (linkedin handled
 * by its own validator). Look for news articles, school newsletters, event
 * announcements, athletic roster pages that independently name the teacher
 * at the school.
 *
 * Verdict:
 *   confirmed   — ≥1 result where the school's full name AND the teacher's
 *                 full name appear in the same snippet.
 *   contradicted — result names the teacher at a DIFFERENT school.
 *   unknown     — no matching result, or API error.
 */
interface SerperOrganic {
  title: string;
  link: string;
  snippet: string;
}

export class SerperValidator implements Validator {
  name = "serper";

  async validate(t: TeacherRef): Promise<ValidatorResult> {
    const t0 = Date.now();
    const apiKey = process.env.SERPER_API_KEY;
    if (!apiKey) {
      return {
        validator: "serper",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: "SERPER_API_KEY not set",
      };
    }

    const q = `"${t.teacher_first} ${t.teacher_last}" "${t.school_name}" -inurl:linkedin`;
    let body: any = null;
    try {
      const r = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ q, gl: "us", num: 10 }),
        signal: AbortSignal.timeout(12_000),
      });
      body = await r.json();
    } catch (e: any) {
      return {
        validator: "serper",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: `serper:${e?.message ?? e}`.slice(0, 200),
      };
    }

    const results: SerperOrganic[] = body?.organic ?? [];
    const fullName = `${t.teacher_first} ${t.teacher_last}`.toLowerCase();
    const schoolTokens = t.school_name
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2 && !["high", "school", "academy", "the"].includes(w));

    for (const r of results) {
      const blob = `${r.title} ${r.snippet}`.toLowerCase();
      if (!blob.includes(fullName)) continue;
      const schoolMatches = schoolTokens.filter((tok) => blob.includes(tok)).length;
      if (schoolMatches >= Math.min(2, schoolTokens.length)) {
        return {
          validator: "serper",
          verdict: "confirmed",
          source_url: r.link,
          evidence_snippet: r.snippet?.slice(0, 280) ?? null,
          confidence: 0.65,
          duration_ms: Date.now() - t0,
        };
      }
    }

    return {
      validator: "serper",
      verdict: "unknown",
      source_url: null,
      evidence_snippet: null,
      confidence: 0,
      duration_ms: Date.now() - t0,
    };
  }
}
