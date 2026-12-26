import type { GroupHeadingProps, ExtraGroupProps } from "./ExtraGroup.types.ts";
/**
 * A group's heading inside a list: "Needs you" over its rows, say.
 * @param props what the heading is given
 * @param props.label the heading
 */
export const GroupHeading = ({ label }: GroupHeadingProps) => <div className="runs-extra-row run-meta" role="heading" aria-level={3}>{label}</div>;

/**
 * A list below the runs, in the run list's group pattern: its heading with how many it holds, over its rows.
 * @param props the list's heading, its count and its rows
 * @param props.label the list's heading
 * @param props.count how many rows it holds
 * @param props.children the rows
 */
export function ExtraGroup({ label, count, children }: ExtraGroupProps) {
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
