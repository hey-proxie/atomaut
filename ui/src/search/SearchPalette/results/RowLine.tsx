import { Highlighted } from "./Highlighted.tsx";
import type { RowLineProps } from "./RowLine.types.ts";

/**
 * A row's key and title.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.query the words to highlight
 */
export function RowLine({ match, query }: RowLineProps) {
  return (
    <div className="search-row-line">
      <span className="search-key"><Highlighted text={match.key} query={query} /></span>
      <span className="search-title"><Highlighted text={match.title} query={query} /></span>
    </div>
  );
}
