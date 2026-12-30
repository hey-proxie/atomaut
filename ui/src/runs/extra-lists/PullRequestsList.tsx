import { safeHref, unlistedPulls } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import { ExtraGroup } from "./ExtraGroup.tsx";
import type { PullRequestsListProps, PullRowProps } from "./PullRequestsList.types.ts";

/**
 * The open pull requests the pool has read that no run lists, as `ui.html`'s "Pull requests" list: a person's pull request, or one no run has. Not drawn when there are none.
 * @param props the list's content
 * @param props.entries the board's entries the pool has read
 * @param props.reviews the review text the pool has read for each pull request
 * @param props.runLog the run log, when there is one, that shows which pull requests a run lists
 */
export function PullRequestsList({ entries, reviews, runLog }: PullRequestsListProps) {
  const pulls = unlistedPulls(entries, reviews, runLog);
  if (pulls.length === 0) return null;
  return (
    <ExtraGroup label="Pull requests" count={pulls.length}>
      {pulls.map((pull) => <PullRow key={pull.url} pull={pull} />)}
    </ExtraGroup>
  );
}

function PullRow({ pull }: PullRowProps) {
  const href = safeHref(pull.url);
  return (
    <div className="runs-extra-row">
      {href === "" ? <span className="run-title">{pull.label}</span> : <a className="run-title" href={href} target="_blank" rel="noreferrer">{pull.label}</a>}
      <div className="run-meta">{pull.text}</div>
    </div>
  );
}
