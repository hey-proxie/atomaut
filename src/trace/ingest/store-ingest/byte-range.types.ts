/**
 * The types of `byte-range.ts`.
 */

import type { ByteMeter } from "./byte-range.ts";

/** A range of a file to read, and the counter its bytes are added to. */
export type RangeRead = { file: string; start: number; end: number; meter: ByteMeter; };
