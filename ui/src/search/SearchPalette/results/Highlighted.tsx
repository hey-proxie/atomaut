import { partsOf } from "../../search-model.ts";
import type { HighlightedProps } from "./Highlighted.types.ts";

/**
 * `text` with the stretches that match `query` highlighted.
 * @param props the highlighted text's props
 * @param props.text the text to draw
 * @param props.query the words to highlight within it
 */
export function Highlighted({ text, query }: HighlightedProps) {
  return <>{partsOf(text, query).map((part, index) => (part.hit ? <mark key={index} className="search-hit">{part.text}</mark> : <span key={index}>{part.text}</span>))}</>;
}
