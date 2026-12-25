/** An open row as the labels and state reads give it: its number, state, creation time and labels, any of which may be absent. */
export type OpenRow = { number: number; state?: string; createdAt?: string; labels?: (string | { name?: string; })[]; };
/** The options that give the clock a row's age is measured against, when there is one. */
export type NowOption = { now?: number; };
/** The clock, in epoch ms, that a row's age is measured against. */
export type Clock = { now: number; };
/** A row's labels, as `gh` returns them: plain names or `{ name }` objects. */
export type LabelledRow = { labels?: (string | { name?: string; })[]; };
/** A row's creation time, which may be missing or unparseable. */
export type DatedRow = { createdAt?: string; };
/** A row that holds not exactly one state label: `NONE` holds none, `MANY` holds two or more. */
export type StateLabelFinding = { number: number; labels: string[]; kind: "NONE" | "MANY"; };
