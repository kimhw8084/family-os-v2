import type { Provenance, Sourced } from "./provenance.ts";
import { compareDates, isDateOnly } from "./dates.ts";

export interface EffectiveVersion<T> {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: "confirmed" | "estimated" | "stale" | "disputed";
  value: T;
  provenance: Provenance;
}

export function resolveEffectiveVersion<T>(versions: EffectiveVersion<T>[], asOf: string): Sourced<T> {
  if (!isDateOnly(asOf)) return { status: "unknown", value: null, provenance: null, reason: `Invalid as-of date: ${asOf}` };
  for (const version of versions) {
    if (!isDateOnly(version.effectiveFrom) || (version.effectiveTo !== null && !isDateOnly(version.effectiveTo))) {
      return { status: "unknown", value: null, provenance: version.provenance, reason: `Invalid effective date in terms version ${version.id}` };
    }
    if (version.effectiveTo !== null && compareDates(version.effectiveFrom, version.effectiveTo) > 0) {
      return { status: "unknown", value: null, provenance: version.provenance, reason: `Effective date range is reversed in terms version ${version.id}` };
    }
  }
  const effective = versions.filter((version) => compareDates(version.effectiveFrom, asOf) <= 0 &&
    (version.effectiveTo == null || compareDates(asOf, version.effectiveTo) <= 0));
  if (effective.length === 0) return { status: "unknown", value: null, provenance: null, reason: `No sourced terms cover ${asOf}` };
  if (effective.length > 1) return { status: "disputed", value: null, provenance: effective.map((version) => version.provenance), reason: "Multiple terms versions overlap for this date" };
  const [version] = effective;
  if (version.status === "confirmed") return { status: "confirmed", value: version.value, provenance: version.provenance };
  if (version.status === "disputed") return { status: "disputed", value: null, provenance: [version.provenance], reason: "Terms source is disputed" };
  return {
    status: version.status,
    value: version.value,
    provenance: version.provenance,
    reason: version.status === "stale" ? "Terms evidence is stale" : version.status === "estimated" ? "Terms are estimated and require confirmation" : "Terms are disputed",
  };
}

