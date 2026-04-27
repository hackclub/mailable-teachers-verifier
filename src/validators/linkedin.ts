import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * LinkedIn validator (Stagehand + Claude).
 *
 * Strategy:
 *   1. Open google.com and search: `"First Last" site:linkedin.com/in "<school>"`
 *   2. Click the top LinkedIn profile result
 *   3. Ask the LLM to extract the current role and company from the profile
 *   4. Compare company to our school_name (fuzzy) — if it matches, verdict="confirmed"
 *
 * Uses Google as the entry point rather than LinkedIn's own search because
 * LinkedIn's logged-out search is heavily gated; Google indexes the public
 * preview of most profiles.
 */
const ExtractionSchema = z.object({
  name: z.string().nullable(),
  current_role: z.string().nullable(),
  current_company: z.string().nullable(),
  profile_url: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});

function fuzzyMatchSchool(claimed: string | null, expected: string): boolean {
  if (!claimed) return false;
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\b(high school|school|academy|hs|preparatory|prep|charter)\b/g, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const a = norm(claimed);
  const b = norm(expected);
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const aTokens = new Set(a.split(" ").filter((t) => t.length > 2));
  const bTokens = new Set(b.split(" ").filter((t) => t.length > 2));
  let shared = 0;
  for (const t of aTokens) if (bTokens.has(t)) shared++;
  return shared >= 2;
}

export class LinkedInValidator implements Validator {
  name = "linkedin";

  async validate(t: TeacherRef): Promise<ValidatorResult> {
    const t0 = Date.now();
    const stagehand = new Stagehand({
      env: "LOCAL",
      modelName: (process.env.VERIFIER_MODEL ?? "claude-sonnet-4-6") as any,
      modelClientOptions: { apiKey: process.env.ANTHROPIC_API_KEY! },
      verbose: 0,
    });

    try {
      await stagehand.init();
      const page = stagehand.page;

      const query = `"${t.teacher_first} ${t.teacher_last}" site:linkedin.com/in "${t.school_name}"`;
      await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}`);

      // Use Stagehand to click the first linkedin.com/in/ result.
      await page.act("Click the first LinkedIn profile result (URL contains linkedin.com/in/)");

      // LinkedIn will show a public preview (or redirect to login). Either way,
      // extract whatever is visible.
      const extracted = await page.extract({
        instruction:
          "Extract the person's name, their current job role, their current employer/school, " +
          "and the URL of this profile. If the page is a login wall and nothing is visible, " +
          "return nulls and confidence 0. Assess how confident you are that this is the same " +
          "person described by the initial search query (teacher name + school).",
        schema: ExtractionSchema,
      });

      await stagehand.close();

      const confirmed =
        extracted.current_company != null &&
        fuzzyMatchSchool(extracted.current_company, t.school_name);

      return {
        validator: "linkedin",
        verdict: confirmed ? "confirmed" : extracted.current_company ? "contradicted" : "unknown",
        source_url: extracted.profile_url,
        evidence_snippet:
          extracted.current_role && extracted.current_company
            ? `${extracted.current_role} @ ${extracted.current_company}`
            : null,
        confidence: extracted.confidence,
        model_used: process.env.VERIFIER_MODEL ?? "claude-sonnet-4-6",
        duration_ms: Date.now() - t0,
      };
    } catch (e: any) {
      try {
        await stagehand.close();
      } catch {}
      return {
        validator: "linkedin",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}`,
      };
    }
  }
}
