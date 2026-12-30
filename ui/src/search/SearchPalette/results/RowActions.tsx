import { runHref } from "../../../shell/routes.ts";
import type { RowActionsProps } from "./RowActions.types.ts";

/**
 * A row's Open ticket and View run actions.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.tabIndex the tab index of the actions
 * @param props.context what every row needs of the palette
 */
export function RowActions({ match, tabIndex, context }: RowActionsProps) {
  return (
    <div className="search-actions">
      {match.ticket === null ? null : <button type="button" className="search-action" tabIndex={tabIndex} onClick={() => context.onOpen(match)}>Open ticket</button>}
      {match.run === null ? null : <a className="search-action" href={runHref(match.key)} tabIndex={tabIndex} onClick={() => context.onRun(match)}>View run</a>}
    </div>
  );
}
