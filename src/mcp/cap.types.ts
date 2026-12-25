/** The options of `fitLines`: the most UTF-8 bytes the answer may take, and whether the last lines are kept rather than the first. */
export type FitOptions = { limit?: number; fromEnd?: boolean };

/** The options of `newestLines`: the most UTF-8 bytes the answer may take, and the sentence that says how many older lines were left out. */
export type NewestLinesOptions = Readonly<{ leftOut: (count: number) => string; limit?: number }>;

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

/** A record with some of its lists trimmed, and the note of what each lost, by the path of the list. */
export type Trimmed = Readonly<{ record: unknown; omitted: Readonly<Record<string, OmittedList>> }>;

/** The items of a list split into those kept, in their order, and those dropped. */
export type SplitItems = Readonly<{ kept: unknown[]; dropped: unknown[] }>;

/** One item of a test list: its ticket key, the time it was written at, and its text. */
export type CapItem = Readonly<{ key: string; at: number; text: string }>;

/** What a trimmed list's note says in the test answers: how many were dropped, how to read them, and their keys. */
export type DroppedWithKeys = { dropped: number; get: string; keys: string[] };

/** A test answer with a `list` that was trimmed, beside another field, and the note of what was dropped. */
export type TrimmedListAnswer = { list: CapItem[]; other: string; omitted: Record<string, DroppedWithKeys> };

/** A test answer whose only field is a trimmed `list`. */
export type OnlyListAnswer = { list: CapItem[] };

/** A test answer whose `list` is trimmed, and whose note names the list's keys. */
export type ListKeysAnswer = { list: CapItem[]; omitted: { list: { keys: string[] } } };

/** A test answer with two lists, the first of which may be empty, and the notes of what each dropped. */
export type TwoListsAnswer = { first: CapItem[]; omitted: Record<string, { dropped: number }> };

/** A test answer whose list is nested under `queue`, with the note of what was dropped from it. */
export type NestedQueueAnswer = { queue: { entries: CapItem[]; max: number }; omitted: Record<string, { dropped: number }> };

/** A test answer for a record that is itself a list, trimmed to `items`, with the note of what was dropped. */
export type RootListAnswer = { items: CapItem[]; omitted: { items: { dropped: number; get: string } } };
