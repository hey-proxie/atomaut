import type { PaletteStateViewProps } from "../../SearchPalette.types.ts";
import { ResultRow } from "./ResultRow.tsx";
import { SkeletonRows } from "./SkeletonRows.tsx";

/**
 * The listbox of the matching rows, or the skeleton rows while the search runs.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
export function SearchList({ state, view }: PaletteStateViewProps) {
  return (
    <ul id="search-results" role="listbox" aria-label="Matching tickets" aria-busy={view.searching} className="search-list">
      {view.searching ? <SkeletonRows /> : state.results.rows.map((match, index) => (
        <ResultRow key={match.key} match={match} index={index} active={index === view.active} context={view.context} />
      ))}
    </ul>
  );
}
