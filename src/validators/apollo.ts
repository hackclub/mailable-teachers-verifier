import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * Apollo.io people search.
 *
 * Uses the `people/match` endpoint: given first/last name and an
 * organization domain, Apollo returns the best matching person with their
 * current employer. If Apollo's match says they work at the same
 * district/school → confirmed. If it says they work at a different org →
 * contradicted.
 */
export class ApolloValidator implements Validator {
  name = "apollo";

  async validate(t: TeacherRef): Promise<ValidatorResult> {
    const t0 = Date.now();
    const apiKey = process.env.APOLLO_API_KEY;
    if (!apiKey) {
      return {
        validator: "apollo",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: "APOLLO_API_KEY not set",
      };
    }

    try {
      const r = await fetch("https://api.apollo.io/v1/people/match", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": apiKey,
        },
        body: JSON.stringify({
          first_name: t.teacher_first,
          last_name: t.teacher_last,
          organization_name: t.school_name,
          reveal_personal_emails: false,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      const body = await r.json();
      const p = body?.person;
      if (!p) {
        return {
          validator: "apollo",
          verdict: "unknown",
          source_url: null,
          evidence_snippet: null,
          confidence: 0,
          duration_ms: Date.now() - t0,
        };
      }

      const apolloOrg = (p.organization?.name ?? "").toLowerCase();
      const ourSchool = t.school_name.toLowerCase();
      const matches =
        apolloOrg &&
        (apolloOrg.includes(ourSchool) ||
          ourSchool.includes(apolloOrg) ||
          // school + district shared tokens
          apolloOrg.split(/\s+/).some((w) => w.length > 3 && ourSchool.includes(w)));

      return {
        validator: "apollo",
        verdict: matches ? "confirmed" : apolloOrg ? "contradicted" : "unknown",
        source_url: p.linkedin_url ?? null,
        evidence_snippet: p.title ? `${p.title} @ ${apolloOrg}` : null,
        confidence: matches ? 0.7 : 0.3,
        duration_ms: Date.now() - t0,
      };
    } catch (e: any) {
      return {
        validator: "apollo",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: `apollo:${String(e?.message ?? e).slice(0, 200)}`,
      };
    }
  }
}
