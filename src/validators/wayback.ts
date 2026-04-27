import type { Validator } from "./types.js";
import type { TeacherRef, ValidatorResult } from "../types.js";

/**
 * Wayback validator (scripted, no LLM).
 *
 * Strategy:
 *   Fetch the school's current staff URL from Wayback at t-12mo and t-24mo.
 *   If the teacher's name appears in either snapshot, that's strong evidence
 *   they've been at the school for multiple years → confirmed.
 *
 * Weak form of validation — if the page hasn't been archived, verdict=unknown.
 * Never returns contradicted (absence ≠ contradiction).
 */
async function fetchSnapshot(
  staffUrl: string,
  daysAgo: number,
): Promise<{ snapshotUrl: string; body: string } | null> {
  const ts = new Date(Date.now() - daysAgo * 24 * 3600 * 1000);
  const tsStr =
    ts.getUTCFullYear().toString() +
    String(ts.getUTCMonth() + 1).padStart(2, "0") +
    String(ts.getUTCDate()).padStart(2, "0");
  const availUrl =
    `https://archive.org/wayback/available?url=${encodeURIComponent(staffUrl)}&timestamp=${tsStr}`;
  let avail;
  try {
    const r = await fetch(availUrl, { signal: AbortSignal.timeout(12_000) });
    avail = await r.json();
  } catch {
    return null;
  }
  const snap = avail?.archived_snapshots?.closest?.url;
  if (!snap) return null;
  try {
    const r2 = await fetch(snap, { signal: AbortSignal.timeout(15_000) });
    const body = await r2.text();
    return { snapshotUrl: snap, body };
  } catch {
    return null;
  }
}

export class WaybackValidator implements Validator {
  name = "wayback";

  async validate(t: TeacherRef): Promise<ValidatorResult> {
    const t0 = Date.now();
    // The staff_url lives on staff_scrape_targets; the orchestrator will have
    // joined it in. For now, we derive it lazily from high_schools.website —
    // but ideally TeacherRef carries the URL too. We leave that wiring to the
    // orchestrator; see orchestrator/runner.ts.
    const urlHint = (t as any).staff_url as string | undefined;
    if (!urlHint) {
      return {
        validator: "wayback",
        verdict: "unknown",
        source_url: null,
        evidence_snippet: null,
        confidence: 0,
        duration_ms: Date.now() - t0,
        error: "no staff_url on TeacherRef",
      };
    }

    const needle =
      `${t.teacher_first} ${t.teacher_last}`.toLowerCase();

    for (const daysAgo of [365, 730]) {
      const snap = await fetchSnapshot(urlHint, daysAgo);
      if (!snap) continue;
      if (snap.body.toLowerCase().includes(needle)) {
        return {
          validator: "wayback",
          verdict: "confirmed",
          source_url: snap.snapshotUrl,
          evidence_snippet: `Name appeared on the staff page ${daysAgo} days ago`,
          confidence: 0.8,
          duration_ms: Date.now() - t0,
        };
      }
    }

    return {
      validator: "wayback",
      verdict: "unknown",
      source_url: null,
      evidence_snippet: "No archived snapshot contained the name",
      confidence: 0,
      duration_ms: Date.now() - t0,
    };
  }
}
