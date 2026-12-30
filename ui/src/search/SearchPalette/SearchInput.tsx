import type { PaletteStateViewProps } from "../SearchPalette.types.ts";

/**
 * The palette's input: the typed words, and the keys its rows answer to.
 * @param props the input's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
export function SearchInput({ state, view }: PaletteStateViewProps) {
  return (
    <input
      ref={state.input} type="text" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-label="Search tickets" aria-controls="search-results" autoComplete="off" className="search-input"
      placeholder="Search every ticket by key, title, project, goal or person" value={state.text} {...(state.results.rows.length === 0 ? {} : { "aria-activedescendant": `search-option-${view.active}` })}
      onChange={(event) => { state.setText(event.target.value); state.setChosen(0); }} onKeyDown={view.onKey}
    />
  );
}
