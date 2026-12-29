import { SearchIcon } from "../SearchIcon.tsx";
import type { PaletteStateViewProps } from "../SearchPalette.types.ts";
import { CloseButton } from "./CloseButton.tsx";
import { SearchInput } from "./SearchInput.tsx";

/**
 * The search box: the icon, the input and the Close button.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
export function SearchBox({ state, view }: PaletteStateViewProps) {
  return (
    <div className="search-box">
      <SearchIcon />
      <SearchInput state={state} view={view} />
      <CloseButton onClose={state.onClose} />
    </div>
  );
}
