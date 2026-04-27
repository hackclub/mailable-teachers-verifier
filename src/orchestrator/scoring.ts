import type {
  AggregatedScore,
  ConfidenceTier,
  TeacherRef,
  ValidatorName,
  ValidatorResult,
} from "../types.js";

export function aggregate(
  teacher: TeacherRef,
  results: ValidatorResult[],
): AggregatedScore {
  let confirmations = 0;
  let contradictions = 0;
  let unknowns = 0;
  let totalDur = 0;
  let totalCost = 0;
  const perValidator: Record<ValidatorName, ValidatorResult | null> = {
    linkedin: null,
    state_license: null,
    athletics: null,
    wayback: null,
    serper: null,
    apollo: null,
  };

  for (const r of results) {
    perValidator[r.validator] = r;
    totalDur += r.duration_ms;
    totalCost += r.cost_usd ?? 0;
    if (r.verdict === "confirmed") confirmations++;
    else if (r.verdict === "contradicted") contradictions++;
    else unknowns++;
  }

  // Any contradiction is a strong negative signal — one trusted source
  // contradicting pulls the tier down.
  let tier: ConfidenceTier;
  if (contradictions >= 2) tier = "STALE_SUSPECT";
  else if (confirmations >= 3) tier = "VERIFIED";
  else if (confirmations >= 2) tier = "LIKELY";
  else if (confirmations === 1) tier = "WEAK";
  else tier = "STALE_SUSPECT";

  return {
    teacher,
    tier,
    confirmations,
    contradictions,
    unknowns,
    per_validator: perValidator,
    total_duration_ms: totalDur,
    total_cost_usd: totalCost,
  };
}
