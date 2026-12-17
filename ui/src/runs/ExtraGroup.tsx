import type { ReactNode } from "react";

/**
 * A group's heading inside a list: "Needs you" over its rows, say.
 * @param props what the heading is given
 * @param props.label the heading
 */
export const GroupHeading = ({ label }: Readonly<{ label: string }>) => <div className="runs-extra-row run-meta" role="heading" aria-level={3}>{label}</div>;

/** A list below the runs, in the run list's group pattern: its heading with how many it holds, over its rows. */
export function ExtraGroup({ label, count, children }: Readonly<{ label: string; count: number; children: ReactNode }>) {
  return (
    <section className="runs-list runs-extra" aria-label={label}>
      <div className="runs-extra-head">
        <span className="runs-head-label">{label}</span>
        <span className="runs-head-count">{count}</span>
      </div>
      {children}
    </section>
  );
}
