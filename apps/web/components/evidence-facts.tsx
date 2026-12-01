import type { ReactNode } from "react";

export type EvidenceFactItem = {
  label: string;
  value: ReactNode;
  reason?: string;
  testId?: string;
};

/** Compact, semantic fact layout that preserves unknown reasons for assistive tech and hover. */
export function EvidenceFacts({
  items,
  columns = 3,
  className = "",
}: {
  items: EvidenceFactItem[];
  columns?: 2 | 3 | 4;
  className?: string;
}) {
  return <dl className={`evidence-facts evidence-facts--${columns} ${className}`.trim()}>
    {items.map((item) => <div key={item.label}>
      <dt>{item.label}</dt>
      <dd data-testid={item.testId} title={item.reason} aria-label={item.reason}>{item.value}</dd>
    </div>)}
  </dl>;
}
