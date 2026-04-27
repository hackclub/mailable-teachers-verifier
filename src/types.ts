// Core domain types shared across validators and the orchestrator.

export type Verdict = "confirmed" | "contradicted" | "unknown";

export type ValidatorName =
  | "linkedin"
  | "state_license"
  | "athletics"
  | "wayback"
  | "serper"
  | "apollo";

export interface TeacherRef {
  hs_id: number;           // FK into public.high_schools
  school_name: string;
  school_state: string;    // 2-letter code
  school_city: string;
  teacher_first: string;
  teacher_last: string;
  teacher_title?: string | null;
}

export interface ValidatorResult {
  validator: ValidatorName;
  verdict: Verdict;
  source_url: string | null;
  evidence_snippet: string | null;    // short text we can show an auditor
  confidence: number;                  // 0–1, validator's own estimate
  model_used?: string | null;          // which LLM, if any
  cost_usd?: number | null;            // best-effort estimate
  duration_ms: number;
  error?: string | null;               // non-null if verdict=="unknown" due to failure
}

export type ConfidenceTier =
  | "VERIFIED"        // 3+ confirmations
  | "LIKELY"          // 2 confirmations
  | "WEAK"            // 1 confirmation
  | "STALE_SUSPECT";  // 0 confirmations (and ≥3 validators actually returned)

export interface AggregatedScore {
  teacher: TeacherRef;
  tier: ConfidenceTier;
  confirmations: number;
  contradictions: number;
  unknowns: number;
  per_validator: Record<ValidatorName, ValidatorResult | null>;
  total_duration_ms: number;
  total_cost_usd: number;
}
