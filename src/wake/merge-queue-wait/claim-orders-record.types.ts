import type { appendFileSync, readFileSync } from "node:fs";
import type { LineWriter } from "../index.types.ts";

/** The file seams the claim-orders record is read, appended and warned through; each defaults to the real call. */
export type ClaimOrdersSeams = { read?: typeof readFileSync; append?: typeof appendFileSync; warn?: LineWriter; };

/** One line of the claim-orders file, the per-claim counts it adds to, and where a skipped line is reported. */
export type ClaimCountLine = { line: string; path: string; counts: Map<string, number>; warn: LineWriter; };
