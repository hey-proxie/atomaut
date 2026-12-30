import { Highlighted } from "./Highlighted.tsx";
import { RowLine } from "./RowLine.tsx";
import type { RowMainProps } from "./RowMain.types.ts";

/**
 * The text of a row: its key and title on one line, and its meta line when it has one.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.query the words to highlight
 * @param props.meta the row's meta line, or null
 */
export function RowMain({ match, query, meta }: RowMainProps) {
  return (
    <div className="search-row-main">
      <RowLine match={match} query={query} />
      {meta === null ? null : <div className="search-meta"><Highlighted text={meta} query={query} /></div>}
    </div>
  );
}
