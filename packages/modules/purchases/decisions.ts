import type { UnitDecision, UnitDecisionState } from "./types.ts";

export interface DecisionChange {
  unitId: string;
  expectedVersion: number;
  state: UnitDecisionState;
  actorId: string;
  decidedAt: string;
  reason?: string | null;
  sourceEvidenceId?: string | null;
  confirmAmbiguous?: boolean;
}

export function changeUnitDecision(current: UnitDecision, change: DecisionChange, activeReturnUnitIds: ReadonlySet<string>): UnitDecision {
  if (change.unitId !== current.unitId) throw new Error("Decision unit ID mismatch");
  if (change.expectedVersion !== current.version) throw new VersionConflictError(current.version);
  if (current.state === "return" && activeReturnUnitIds.has(current.unitId) && change.state !== "return") {
    throw new Error("An active return allocation must be canceled or superseded before changing this decision");
  }
  if (change.state === "return" && !change.confirmAmbiguous && (change.reason == null || change.reason.trim() === "")) {
    throw new Error("A reason or explicit ambiguity confirmation is required for this return decision");
  }
  return {
    ...current,
    state: change.state,
    ownerId: change.actorId,
    decidedAt: change.decidedAt,
    reason: change.reason ?? null,
    sourceEvidenceId: change.sourceEvidenceId ?? null,
    version: current.version + 1,
  };
}

export function changeUnitDecisions(
  current: UnitDecision[],
  changes: DecisionChange[],
  activeReturnUnitIds: ReadonlySet<string>,
): UnitDecision[] {
  if (new Set(changes.map((item) => item.unitId)).size !== changes.length) throw new Error("A batch cannot include a unit more than once");
  const byId = new Map(current.map((item) => [item.unitId, item]));
  if (changes.some((item) => !byId.has(item.unitId))) throw new Error("A decision references an unknown unit");
  // Validate all versions and conflicts before producing any changes.
  for (const change of changes) {
    const existing = byId.get(change.unitId)!;
    if (change.expectedVersion !== existing.version) throw new VersionConflictError(existing.version);
    if (existing.state === "return" && activeReturnUnitIds.has(existing.unitId) && change.state !== "return") {
      throw new Error("An active return allocation must be canceled or superseded before changing this decision");
    }
    if (change.state === "return" && !change.confirmAmbiguous && (change.reason == null || change.reason.trim() === "")) {
      throw new Error("A reason or explicit ambiguity confirmation is required for this return decision");
    }
  }
  return changes.map((change) => changeUnitDecision(byId.get(change.unitId)!, change, activeReturnUnitIds));
}

export class VersionConflictError extends Error {
  readonly status = 409;
  readonly currentVersion: number;

  constructor(currentVersion: number) {
    super("The purchase decision changed since it was loaded");
    this.name = "VersionConflictError";
    this.currentVersion = currentVersion;
  }
}
