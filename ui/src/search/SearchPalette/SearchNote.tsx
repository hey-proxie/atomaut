import { SEARCH_HINT } from "../search-model.ts";
import type { NoteProps } from "./SearchNote.types.ts";

/**
 * The centred note of an empty result, or of a palette nothing was opened from yet.
 * @param props the note's props
 * @param props.title the note's title, or null for none
 */
export function Note({ title }: NoteProps) {
  return (
    <div className="search-note">
      {title === null ? null : <div className="search-note-title">{title}</div>}
      <div className="search-note-text">{SEARCH_HINT}</div>
    </div>
  );
}
