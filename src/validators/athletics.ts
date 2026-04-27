import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * Athletics validator (Stagehand + Claude).
 *
 * Premise: coaches at public high schools are almost always teachers at that
 * same school. Athletics rosters are updated every season (unlike general
 * staff pages), so a hit here is a very fresh signal.
 *
 * Strategy:
 *   Google `"First Last" "<school name>" coach OR athletics` and ask the
 *   model to open the top result if it's on the school's athletics subdomain
 *   or a state athletic association site, then extract the coach record.
 */
const CoachSchema = z.object({
  found_on_page: z.boolean(),
  sport_or_role: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});

export class AthleticsValidator implements Validator {
  name = "athletics";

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
      const q =
        `"${t.teacher_first} ${t.teacher_last}" "${t.school_name}" (coach OR athletics OR roster)`;
      await page.goto(`https://www.google.com/search?q=${encodeURIComponent(q)}`);

      await page.act(
        "Click the top result whose URL is on the school's own athletics subdomain " +
          "(contains 'athletics' or is a state athletic association site). " +
          "Skip LinkedIn, news aggregators, or directories.",
      );

      const extracted = await page.extract({
        instruction:
          "Determine whether this page names the teacher as a coach or athletic-department " +
          "staff at the named school. Extract their sport or role if present.",
        schema: CoachSchema,
      });

      const currentUrl = page.url();
      await stagehand.close();

      return {
        validator: "athletics",
        verdict: extracted.found_on_page ? "confirmed" : "unknown",
        source_url: currentUrl,
        evidence_snippet: extracted.sport_or_role,
        confidence: extracted.confidence,
        model_used: process.env.VERIFIER_MODEL ?? "claude-sonnet-4-6",
        duration_ms: Date.now() - t0,
      };
    } catch (e: any) {
      try {
        await stagehand.close();
      } catch {}
      return {
        validator: "athletics",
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
