import type { RecentNotesProps } from "./RecentNotes.types.ts";

/**
 * The notes about Recently opened: that it cannot be read, and its heading over the rows it lists.
 * @param props the palette's props
 * @param props.results the search's results
 */
export function RecentNotes({ results }: RecentNotesProps) {
  return (
    <>
      {results.recentUnreadable === null ? null : <div role="status" className="search-recent-unreadable">Recently opened could not be read: {results.recentUnreadable}.</div>}
      {results.recent && results.rows.length > 0 ? <div className="search-heading">Recently opened</div> : null}
    </>
  );
}
