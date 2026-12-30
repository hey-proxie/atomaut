/**
 * The secret check every answer passes before it leaves the store's host, over the one list of patterns (`secret-text.ts`). A row with a match is dropped whole: nothing is replaced inside it, because a wrong cut
 * would show part of a secret. A row too long to judge is dropped unread, and rows are judged in turns, so that the board's thread is held only briefly. PURE.
 * @module
 */
import { setImmediate as nextTurn } from "node:timers/promises";

import { secretLines } from "../secret-text.ts";
import type { Judged, Row, Turn } from "./door.types.ts";
import { FIELD_CHARS, JUDGED_CHARS } from "./limits.ts";

/** Whether any of `texts` holds a secret. The lines of one text are judged together, so a key block inside it counts from its BEGIN line to its END line. */
export const hasSecretIn = (texts: readonly string[]): boolean => texts.some((text) => secretLines(text.split("\n")).includes(true));

const textsOf = (row: Row): string[] => Object.values(row).filter((value) => typeof value === "string");

const charsOf = (texts: readonly string[]): number => texts.reduce((chars, text) => chars + text.length, 0);

/** Whether `row` is short enough to be judged and holds no secret. */
function isClean(row: Row): boolean {
  const texts = textsOf(row);
  return charsOf(texts) <= JUDGED_CHARS && !hasSecretIn(texts);
}

/** Those of `rows` that may be shown. It waits for a `turn` before the first row, so that two calls in a row are not one hold, and before each row that would take a slice over the limit. */
export async function cleanRows<T extends Row>(rows: readonly T[], turn: Turn = nextTurn): Promise<T[]> {
  const clean: T[] = [];
  let sliceChars = Infinity;
  for (const row of rows) {
    const chars = charsOf(textsOf(row));
    if (sliceChars + chars > JUDGED_CHARS) {
      await turn();
      sliceChars = 0;
    }
    sliceChars += chars;
    if (isClean(row)) clean.push(row);
  }
  return clean;
}

const cutText = (value: string | number): string | number => (typeof value === "string" && value.length > FIELD_CHARS ? `${value.slice(0, FIELD_CHARS)}…` : value);

const isLong = (row: Row): boolean => textsOf(row).some((text) => text.length > FIELD_CHARS);

/** `rows` without those that hold a secret or are too long to judge, each long field then cut: the whole field is judged before it is cut. A `turn` is waited for as {@link cleanRows} says. */
export async function judged<T extends Row>(rows: readonly T[], turn?: Turn): Promise<Judged<T>> {
  const clean = await cleanRows(rows, turn);
  const short = clean.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cutText(value)])) as T);
  return { rows: short, hidden: rows.length - clean.length, shortened: clean.filter((row) => isLong(row)).length };
}

/** What `shortened` rows are said as. */
export const shortenedCut = (shortened: number): string[] => (shortened === 0 ? [] : [`${shortened} line(s) were cut to ${FIELD_CHARS} characters`]);
