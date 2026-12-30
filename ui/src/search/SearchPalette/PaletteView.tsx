import type { PaletteStateProps } from "../SearchPalette.types.ts";
import { viewOf } from "./palette-view.ts";
import { PaletteDialog } from "./PaletteDialog.tsx";

/**
 * The overlay around the palette's dialog.
 * @param props the palette's state
 * @param props.state everything the palette's parts read
 */
export function PaletteView({ state }: PaletteStateProps) {
  const view = viewOf(state);
  return (
    <div className="search-overlay">
      <PaletteDialog state={state} view={view} />
    </div>
  );
}
