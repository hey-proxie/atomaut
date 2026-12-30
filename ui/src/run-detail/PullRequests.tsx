import { PullMark } from "./icons.tsx";
import type { PullRequestsProps } from "./PullRequests.types.ts";
import type { RunBoard } from "./run-detail-model.types.ts";
import { noPullsText } from "./run-detail-model/pull-rows.ts";
import type { PullRow } from "./run-detail-model/pull-rows.types.ts";
/**
 * "Pull requests": each as its label (a link to GitHub), what it says, and its state; a dashed panel says why there are none.
 * @param props what the section is drawn from
 * @param props.rows the pull requests of the run, one row each
 * @param props.board the run's board, which says why there are none
 */
export function PullRequests({ rows, board }: PullRequestsProps) {
  return (
    <section aria-labelledby="h-prs" className="detail-section">
      <h2 id="h-prs" className="detail-heading">Pull requests</h2>
      {pullListOf(rows, board)}
    </section>
  );
}

function pullListOf(rows: readonly PullRow[], board: RunBoard) {
  if (rows.length === 0) return <div className="pulls-none">{noPullsText(board)}</div>;
  return <div className="pulls">{rows.map(pullItem)}</div>;
}

function pullItem({ url, href, label, detail, state, tone }: PullRow, index: number) {
  return (
    <div key={`${index}-${url}`} className="pull-row">
      <PullMark tone={tone} />
      {href === "" ? <span className="pull-label mono">{label}</span> : <a className="pull-label mono link" href={href} target="_blank" rel="noreferrer">{label}</a>}
      <span className="pull-detail">{detail}</span>
      <span className={`pull-state pull-${tone}`}>{state}</span>
    </div>
  );
}
