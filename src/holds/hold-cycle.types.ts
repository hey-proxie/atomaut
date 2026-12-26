import type { Wait } from "./wait-condition.ts";
/**
 * A row or pull request as the cycle sees it. `key` and every `closes` entry are `owner/repo#n`, lower-cased; `home` is the repository a bare `#n` in `waits` names (the party's own).
 * `closes` lists the rows a pull request closes (a row has none).
 */
export type CycleParty = { key: string, home: string, waits: Wait[], closes: string[] };

/** The optional parts of a hold cycle party: what it waits on, what it closes, and its home. */
export type CycleOptions = { waits?: string[]; closes?: string[]; home?: string; };
