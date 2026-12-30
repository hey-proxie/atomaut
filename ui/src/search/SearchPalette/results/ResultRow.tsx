import { metaOf, statusOf } from "../../search-model.ts";
import type { ResultRowProps } from "./ResultRow.types.ts";
import { RowActions } from "./RowActions.tsx";
import { RowMain } from "./RowMain.tsx";

/**
 * One match: its status dot, key, title and "project · goal · owner", its status, and Open ticket (for an open ticket) and View run (for a ticket with a run).
 * Only the active row's actions are in the Tab order; on a screen with no hover every row shows them, to be tapped.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.index the row's place in the list
 * @param props.active whether the row is the active one
 * @param props.context what every row needs of the palette
 */
export function ResultRow({ match, index, active, context }: ResultRowProps) {
  const status = statusOf(match, context.queue);
  const meta = metaOf(match.ticket);
  return (
    <li id={`search-option-${index}`} role="option" aria-selected={active} className="search-row" data-key={match.key} onMouseMove={() => context.onActive(index)}>
      <span aria-hidden="true" className={`search-dot ${status.tone}`} />
      <RowMain match={match} query={context.query} meta={meta} />
      <span className={`search-status ${status.tone}`}>{status.label}</span>
      <RowActions match={match} tabIndex={active ? 0 : -1} context={context} />
    </li>
  );
}
