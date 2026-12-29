/** The series that are whole in an answer of VictoriaMetrics that the door stopped reading, which is no longer JSON. PURE. */
import type { StoredSeries } from "./door.types.ts";

/** A string with its escapes, or a brace: braces inside a string are part of the string's match. */
const STRING_OR_BRACE = /"(?:\\[\s\S]|[^"\\])*"|[{}]/g;
const RESULT = '"result":[';

/** Each whole object of the `result` list of `text`. */
export function wholeSeries(text: string): StoredSeries[] {
  const at = text.indexOf(RESULT);
  if (at === -1) return [];
  const list = text.slice(at + RESULT.length);
  const series: StoredSeries[] = [];
  let depth = 0;
  let start = 0;
  for (const { 0: token, index } of list.matchAll(STRING_OR_BRACE)) {
    if (token === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (token === "}") {
      depth -= 1;
      if (depth === 0) series.push(JSON.parse(list.slice(start, index + 1)) as StoredSeries);
    }
  }
  return series;
}
