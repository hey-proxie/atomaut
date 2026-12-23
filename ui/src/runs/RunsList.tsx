import { Fragment } from "react";
import { footerOf, type Paged } from "./runs-model.ts";
import { RunRow, type RowContext } from "./RunRow.tsx";

/**
 * The runs under their headings, each heading with how many runs the filter puts in its group, and the footer. A filter with no runs says so.
 * @param props what the list is drawn from
 * @param props.page the groups of runs drawn, and how many there are in all
 * @param props.context what each row needs to draw itself and act
 * @param props.onMore called by Load more, to draw more runs
 */
export function RunsList({ page, context, onMore }: Readonly<{ page: Paged; context: RowContext; onMore: () => void }>) {
  return (
    <div className="runs-list">
      {page.groups.map((group) => <RunsGroup key={group.id} group={group} context={context} />)}
      {page.total === 0 ? <div className="runs-none">No runs in this status right now.</div> : null}
      <Footer page={page} onMore={onMore} />
    </div>
  );
}

function RunsGroup({ group, context }: Readonly<{ group: Paged["groups"][number]; context: RowContext }>) {
  return (
    <Fragment>
      <div className="runs-head">
        <span className="runs-head-label">{group.label}</span>
        <span className="runs-head-count">{group.count}</span>
      </div>
      {group.runs.map((entry) => <RunRow key={entry.ticket.key} entry={entry} context={context} />)}
    </Fragment>
  );
}

/**
 * The footer: how many of the runs are drawn, and Load more, which draws 50 more. Hidden when every run is drawn.
 * @param props what the footer is drawn from
 * @param props.page the groups of runs drawn, and how many there are in all
 * @param props.onMore called by Load more, to draw more runs
 */
function Footer({ page, onMore }: Readonly<{ page: Paged; onMore: () => void }>) {
  const words = footerOf(page);
  if (words === null) return null;
  return (
    <div className="runs-footer">
      <span>{words}</span>
      <button type="button" className="ghost ghost-footer" onClick={onMore}>Load more</button>
    </div>
  );
}

