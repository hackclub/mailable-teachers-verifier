import { Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * State teaching-license validator (Stagehand + Claude).
 *
 * Each state runs its own public teacher-credential lookup at a different URL
 * with a different form layout. The dispatcher below maps state codes to a
 * URL + a free-text instruction block for the LLM. Stagehand+Sonnet handles
 * the form navigation; the structured `extract()` call pulls out license
 * status and any current-employer signal.
 *
 * Covered states (roughly 60% of US K-12 enrollment):
 *   CA, TX, NY, FL, PA, IL, OH, GA, NC, MI
 *
 * Unlisted states → verdict="unknown" (not contradicted).
 */
const LookupSchema = z.object({
  found: z.boolean(),
  license_status: z.string().nullable(),       // Active / Expired / Suspended / etc.
  current_district_or_school: z.string().nullable(),
  confidence: z.number().min(0).max(1),
});

const DISPATCH: Record<string, { url: string; prompt: string }> = {
  CA: {
    url: "https://www.ctc.ca.gov/credentials/online-services",
    prompt:
      "Click into the educator/credential lookup. Search by the teacher's first and last name. " +
      "From the results, extract license status and any listed school or district.",
  },
  TX: {
    url: "https://www.tea.texas.gov/texas-educators/certification/educator-certification-online-system-ecos",
    prompt:
      "Navigate to the 'Search for Certified Texas Educators' public lookup. Search by name. " +
      "Extract certification status and area.",
  },
  NY: {
    url: "http://www.highered.nysed.gov/tcert/teach/teachfaq.html",
    prompt:
      "Find the 'Search for Certified Teachers' lookup. Enter the teacher's first and last name. " +
      "Extract certification status from the results.",
  },
  FL: {
    url: "https://flcertifiedteachers.fldoe.org/Certifiedteachers/CertifiedTeachers.aspx",
    prompt:
      "Search by name in the Florida Certified Teachers database. Extract certification status.",
  },
  PA: {
    url: "https://www.teachercertification.pa.gov/Screens/wfPublicAccess.aspx",
    prompt: "Search by name. Extract certificate status.",
  },
  IL: {
    url: "https://apps.isbe.net/EdCertPlus/publicinquiry.aspx",
    prompt: "Search by name. Extract licensure status.",
  },
  OH: {
    url: "https://coreapp.ode.ohio.gov/CORECredentialInquiry/",
    prompt: "Search by name in Ohio CORE credential inquiry. Extract status.",
  },
  GA: {
    url: "https://mygapsc.com/PSC/Services/EducatorSearch.aspx",
    prompt: "Search by name. Extract status.",
  },
  NC: {
    url: "https://vo.licensure.ncpublicschools.gov/datamart/mainMenu.do",
    prompt: "Search by name in NC DPI licensure search. Extract status.",
  },
  MI: {
    url: "https://mileague.mdek12.org/LoginStart.aspx",
    prompt: "Search the Michigan educator lookup by name. Extract status.",
  },
};

export class StateLicenseValidator implements Validator {
  name = "state_license";

  async validate(t: TeacherRef): Promise<ValidatorResult> {
    const t0 = Date.now();
    const cfg = DISPATCH[t.school_state];
    if (!cfg) {
      return {
        validator: "state_license",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: `state ${t.school_state} not in dispatch table`,
      };
    }

    const stagehand = new Stagehand({
      env: "LOCAL",
      modelName: (process.env.VERIFIER_MODEL ?? "claude-sonnet-4-6") as any,
      modelClientOptions: { apiKey: process.env.ANTHROPIC_API_KEY! },
      verbose: 0,
    });

    try {
      await stagehand.init();
      const page = stagehand.page;
      await page.goto(cfg.url);

      await page.act(
        `${cfg.prompt} The teacher's name is: ${t.teacher_first} ${t.teacher_last}.`,
      );

      const extracted = await page.extract({
        instruction:
          "From the current page, determine whether a license/certification record was found " +
          "for this teacher. Extract license status (e.g. Active, Expired), and any current " +
          "school/district listed. Return confidence 0 if the site errored or nothing was found.",
        schema: LookupSchema,
      });

      await stagehand.close();

      // Record is "confirmed" iff found AND license is active. Some states
      // don't expose current employer in the public lookup; an active license
      // is still supporting evidence.
      const confirmed =
        extracted.found && /active|valid|current/i.test(extracted.license_status ?? "");

      return {
        validator: "state_license",
        verdict: confirmed ? "confirmed" : extracted.found ? "contradicted" : "unknown",
        source_url: cfg.url,
        evidence_snippet:
          extracted.license_status
            ? `license=${extracted.license_status}` +
              (extracted.current_district_or_school
                ? ` at ${extracted.current_district_or_school}`
                : "")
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
        validator: "state_license",
        verdict: "unknown",
        source_url: cfg.url,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: `${e?.name ?? "Error"}: ${String(e?.message ?? e).slice(0, 200)}`,
      };
    }
  }
}
