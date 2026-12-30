import { noMatchText } from "../search-model.ts";
import type { PaletteStateViewProps } from "../SearchPalette.types.ts";
import { RecentNotes } from "./RecentNotes.tsx";
import { Refusals } from "./Refusals.tsx";
import { SearchList } from "./results/SearchList.tsx";
import { Note } from "./SearchNote.tsx";

/**
 * The results area: the refusals, the Recently opened notes, the rows and the notes for an empty result.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
export function SearchBody({ state, view }: PaletteStateViewProps) {
  return (
    <div className="search-body">
      <Refusals state={state} />
      <RecentNotes results={state.results} />
      <SearchList state={state} view={view} />
      {state.results.recent && state.results.rows.length === 0 ? <Note title={null} /> : null}
      {state.results.nothingFound ? <Note title={noMatchText(state.results.query)} /> : null}
    </div>
  );
}
