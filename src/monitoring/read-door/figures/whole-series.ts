/** The series that are whole in an answer of VictoriaMetrics that the door stopped reading, which is no longer JSON. PURE. */
import type { StoredSeries } from "../door.types.ts";

/** A string with its escapes, or a brace: braces inside a string are part of the string's match. */
const STRING_OR_BRACE = /"(?:\\[\s\S]|[^"\\])*"|[{}]/g;
const RESULT = '"result":[';

/** Each whole object of the `result` list of `text`. */
export function wholeSeries(text: string): StoredSeries[] {
  const at = text.indexOf(RESULT);
  if (at === -1) return [];
  const list = text.slice(at + RESULT.length);
  const scan = new ObjectScan();
  for (const found of list.matchAll(STRING_OR_BRACE)) scan.take(found[0], found.index);
  return scan.spans.map(([from, to]) => JSON.parse(list.slice(from, to)) as StoredSeries);
}

/** Where the outermost objects of a list begin and end, told its braces one after the other. */
class ObjectScan {
  readonly spans: [from: number, to: number][] = [];
  #depth = 0;
  #from = 0;

  take(token: string, at: number): void {
    if (token === "{") this.#open(at);
    else if (token === "}") this.#close(at + 1);
  }

  #open(at: number): void {
    if (this.#depth === 0) this.#from = at;
    this.#depth += 1;
  }

  #close(to: number): void {
    if (this.#depth === 1) this.spans.push([this.#from, to]);
    this.#depth -= 1;
  }
}
