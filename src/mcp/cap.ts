// @ts-check
/** The most a concise answer says, in UTF-8 bytes. An agent reads every byte it is sent, so a concise answer stays small. */
export const CONCISE_BYTES = 2048;

/** The most a `detail: true` answer says, in UTF-8 bytes. */
export const DETAIL_BYTES = 200 * 1024;

/** How many finished runs one page of `board_status`'s detail lists. A finished run on the host is a few KB, so a page stays well under {@link DETAIL_BYTES}. */
export const FINISHED_PAGE = 50;

const bytesOf = (text: string): number => Buffer.byteLength(text, "utf8");

/**
 * A head line and as many of `lines` as fit in `limit` bytes, one per line, then "and N more" with the way to all of them when some are left out. `fromEnd` keeps the last lines rather than the first, for a log read
 * newest last. The head is always kept; a head over the limit is cut by {@link capText}. PURE.
 * @param head the first line of the answer, always kept whole
 * @param lines the lines to add after the head, in the order they read
 * @param options how much is kept, and from which end
 * @param options.limit the most UTF-8 bytes the answer may take
 * @param options.fromEnd the last lines are kept, not the first
 */
export function fitLines(head: string, lines: readonly string[], options: { limit?: number; fromEnd?: boolean } = {}): string {
  const { limit = CONCISE_BYTES, fromEnd = false } = options;
  const ordered = fromEnd ? [...lines].reverse() : [...lines];
  const kept = leadingLinesWithin(ordered, limit - bytesOf(head));
  const dropped = ordered.length - kept.length;
  const shown = fromEnd ? kept.reverse() : kept;
  const tail = dropped === 0 ? [] : [moreLine(dropped)];
  const parts = fromEnd ? [head, ...tail, ...shown] : [head, ...shown, ...tail];
  return capText(parts.join("\n"), limit);
}

/** The first of `lines` that fit in `room` bytes, each after a newline, keeping room for the "and N more" line while any line follows. PURE. */
function leadingLinesWithin(lines: readonly string[], room: number): string[] {
  let used = 0;
  for (const [index, line] of lines.entries()) {
    used += 1 + bytesOf(line);
    if (used + moreLineRoom(lines.length - index - 1) > room) return lines.slice(0, index);
  }
  return [...lines];
}

/** The bytes held back for the "and N more" line while `left` lines follow the one being placed. PURE. */
const moreLineRoom = (left: number): number => (left === 0 ? 0 : bytesOf(moreLine(left + 1)));

/**
 * `head` and the newest of `lines` that fit in `limit` bytes, saying with `leftOut` how many older ones were dropped. For an answer that must not be asked for again to read the rest, as a tool that typed something
 * cannot be (HEY-5): `leftOut` says where the rest is read. PURE.
 */
export function newestLines(head: string, lines: readonly string[], { leftOut, limit = CONCISE_BYTES }: Readonly<{ leftOut: (count: number) => string; limit?: number }>): string {
  const whole = [head, ...lines].join("\n");
  if (bytesOf(whole) <= limit) return whole;
  let start = 0;
  let used = bytesOf(whole);
  while (start < lines.length && used + bytesOf(leftOut(start)) + 1 > limit) used -= bytesOf(lines[start++]) + 1;
  return capText([head, leftOut(start), ...lines.slice(start)].join("\n"), limit);
}

/** `text` cut to `limit` UTF-8 bytes, never inside a character, with a closing line that says it was cut and by how much; `text` itself when it fits. PURE. */
export function capText(text: string, limit: number): string {
  const size = bytesOf(text);
  if (size <= limit) return text;
  const closing = `\n[cut: ${size} bytes, shown up to ${limit}]`;
  let kept = text.slice(0, Math.max(0, limit - bytesOf(closing)));
  while (bytesOf(kept) + bytesOf(closing) > limit) kept = kept.slice(0, -1);
  return `${kept}${closing}`;
}

const moreLine = (count: number): string => `and ${count} more: call again with detail: true for all of them`;

/**
 * One line of free text, its first line trimmed and cut to `chars` with an ellipsis, so a long reason does not take a whole answer. PURE.
 * @param text the free text to shorten
 * @param chars the most characters kept, the ellipsis included
 */
export function oneLine(text: string, chars = 160): string {
  const line = text.split("\n").map((part) => part.trim()).find((part) => part !== "") ?? "";
  return line.length > chars ? `${line.slice(0, chars - 1)}…` : line;
}

/**
 * The clock time of `at` in UTC, as `03:05Z`. PURE.
 * @param at the time, in ms since the epoch
 */
export const clockOf = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

export { agoWords } from "../lib/ago-words.ts";

/**
 * A list of a record that a `detail: true` answer may trim to fit: where it is (`path`, empty for a record that is itself the list), which items go first (`drop`: from the `front` of a list read oldest
 * first, from the `back` of a list ranked best first, or by a comparator that sorts the first to drop first), and the sentence that says how to read what was dropped (`get`, given the dropped items).
 * `keyOf` names a dropped item's ticket key, listed under `keys` so the caller can read each one.
 */
export type TrimmableList = Readonly<{
  path: readonly string[];
  drop: "front" | "back" | ((first: unknown, second: unknown) => number);
  get: (dropped: readonly unknown[]) => string;
  keyOf?: (item: unknown) => string | undefined;
}>;

/** What a `detail: true` answer says it left out of one list: how many, how to read them, and their keys when the list names them. */
export type OmittedList = Readonly<{ dropped: number; get: string; keys?: readonly string[] }>;

type Trimmed = Readonly<{ record: unknown; omitted: Readonly<Record<string, OmittedList>> }>;

const ITEMS = "items";
const pretty = (value: unknown): string => JSON.stringify(value, null, 2);
const fits = (text: string): boolean => bytesOf(text) <= DETAIL_BYTES;

/** The value at `path` in `record`. PURE. */
const valueAt = (record: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((value, name) => (value !== null && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined), record);

/**
 * The answer's text: the record with its `omitted` note when anything was dropped. PURE.
 * @param trimmed the record after trimming
 * @param trimmed.record the record to answer with
 * @param trimmed.omitted the note of what each list lost
 */
const answerOf = ({ record, omitted }: Trimmed): string =>
  pretty(Object.keys(omitted).length === 0 ? record : { ...(record as Readonly<Record<string, unknown>>), omitted });

/**
 * The full record as a `detail: true` answer: pretty JSON of at most {@link DETAIL_BYTES}, which always parses. A record over the cap drops whole items of `lists`, in their order, as few as fit, and says
 * under a top-level `omitted` how many each lost and how to read them. A record that is itself a list is answered `{ items, omitted }` when it is trimmed. A record still over the cap with every list empty
 * is answered `{ omitted: { record: { bytes, limit, get: whole } } }`. JSON is never cut, since a cut lands inside a string and no parser reads the rest. PURE.
 * @param record the value to answer with in full
 * @param lists the lists that may be trimmed, in the order to trim them
 * @param whole the sentence that says how to read the whole record
 */
export function detailText(record: unknown, lists: readonly TrimmableList[] = [], whole = "the same tool without detail: true"): string {
  const full = pretty(record);
  if (fits(full)) return full;
  const rooted = Array.isArray(record);
  const start: Trimmed = { record: rooted ? { [ITEMS]: record } : record, omitted: {} };
  let trimmed = start;
  for (const list of lists) {
    trimmed = trimList(trimmed, rooted && list.path.length === 0 ? { ...list, path: [ITEMS] } : list);
    if (fits(answerOf(trimmed))) return answerOf(trimmed);
  }
  return pretty({ omitted: { record: { bytes: bytesOf(full), limit: DETAIL_BYTES, get: whole } } });
}

/** `trimmed` with the fewest items of `list` dropped that bring its answer within the cap, found by a binary search over the count; every item dropped when none does. PURE. */
function trimList(trimmed: Trimmed, list: TrimmableList): Trimmed {
  const items = valueAt(trimmed.record, list.path);
  if (!Array.isArray(items) || items.length === 0) return trimmed;
  let [low, high] = [1, items.length];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(answerOf(dropping(trimmed, list, middle)))) high = middle;
    else low = middle + 1;
  }
  return dropping(trimmed, list, low);
}

/** `trimmed` with `count` items dropped from `list`, noted under the list's name. PURE. */
function dropping(trimmed: Trimmed, list: TrimmableList, count: number): Trimmed {
  const { kept, dropped } = splitDropped(valueAt(trimmed.record, list.path) as readonly unknown[], count, list.drop);
  const omitted = count === 0 ? trimmed.omitted : { ...trimmed.omitted, [list.path.join(".")]: omittedOf(list, dropped) };
  return { record: withValueAt(trimmed.record, list.path, kept), omitted };
}

/**
 * What one list's note says of `dropped`. PURE.
 * @param list the list the dropped items came from
 * @param dropped the items dropped from it
 */
function omittedOf(list: TrimmableList, dropped: readonly unknown[]): OmittedList {
  const keys = list.keyOf === undefined ? [] : dropped.map(list.keyOf).filter((key): key is string => key !== undefined);
  return { dropped: dropped.length, get: list.get(dropped), ...(keys.length === 0 ? {} : { keys }) };
}

/** `items` split into what is kept, in its own order, and the first `count` to drop by `drop`. PURE. */
function splitDropped(items: readonly unknown[], count: number, drop: TrimmableList["drop"]): Readonly<{ kept: unknown[]; dropped: unknown[] }> {
  if (drop === "front") return { kept: items.slice(count), dropped: items.slice(0, count) };
  if (drop === "back") return { kept: items.slice(0, items.length - count), dropped: items.slice(items.length - count) };
  const order = items.map((item, index) => ({ item, index })).sort((first, second) => drop(first.item, second.item) || first.index - second.index);
  const droppedAt = new Set(order.slice(0, count).map(({ index }) => index));
  return { kept: items.filter((_, index) => !droppedAt.has(index)), dropped: order.slice(0, count).map(({ item }) => item) };
}

/** `record` with `value` at `path`, copying each object on the way so `record` is unchanged. PURE. */
function withValueAt(record: unknown, path: readonly string[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [name, ...rest] = path;
  const object = record as Readonly<Record<string, unknown>>;
  return { ...object, [name]: withValueAt(object[name], rest, value) };
}
