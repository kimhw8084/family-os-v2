export type EvidenceStatus = "confirmed" | "estimated" | "stale" | "unknown" | "disputed";

export interface Provenance {
  sourceId: string;
  evidenceRef: string;
  capturedAt: string;
  asOf: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  verifiedAt?: string | null;
  policyVersion: string;
}

export type Sourced<T> =
  | { status: "confirmed"; value: T; provenance: Provenance; reason?: null }
  | { status: "estimated"; value: T | null; provenance: Provenance | null; reason: string }
  | { status: "stale"; value: T | null; provenance: Provenance | null; reason: string }
  | { status: "unknown"; value: null; provenance: Provenance | null; reason: string }
  | { status: "disputed"; value: null; provenance: Provenance[]; reason: string };

export function confirmed<T>(value: T, provenance: Provenance): Sourced<T> {
  return { status: "confirmed", value, provenance };
}

export function unknown<T>(reason: string, provenance: Provenance | null = null): Sourced<T> {
  return { status: "unknown", value: null, provenance, reason };
}

export function isConfirmed<T>(value: Sourced<T>): value is Extract<Sourced<T>, { status: "confirmed" }> {
  return value.status === "confirmed";
}

export interface FieldCoverage {
  sourceId: string;
  field: string;
  accountRef: string;
  periodStart: string | null;
  periodEnd: string | null;
  completeness: "complete" | "partial" | "unknown";
  asOf: string;
  lastSuccessfulSync: string | null;
}

