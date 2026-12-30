import type { PaletteStateViewProps } from "../SearchPalette.types.ts";
import { KeyHints } from "./KeyHints.tsx";
import { SearchBody } from "./SearchBody.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SearchScope } from "./SearchScope.tsx";

/**
 * The palette's dialog: the search box, the scope line, the results and the key hints.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
export function PaletteDialog({ state, view }: PaletteStateViewProps) {
  return (
    <div ref={state.dialog} role="dialog" aria-modal="true" aria-label="Search tickets" tabIndex={-1} className="search-palette" onKeyDown={view.onKeyDown}>
      <SearchBox state={state} view={view} />
      <SearchScope count={view.count} />
      <SearchBody state={state} view={view} />
      <KeyHints />
    </div>
  );
}
