/**
 * The secret check every answer passes before it leaves the store's host, over the one list of patterns (`secret-text.ts`). A row with a match is dropped whole: nothing is replaced inside it, because a wrong cut
 * would show part of a secret. PURE.
 * @module
 */
import { secretLines } from "../secret-text.ts";
import type { Judged, Row } from "./door.types.ts";
import { FIELD_CHARS } from "./limits.ts";

/** Whether any of `texts` holds a secret. The lines of one text are judged together, so a key block inside it counts from its BEGIN line to its END line. */
export const hasSecretIn = (texts: readonly string[]): boolean => texts.some((text) => secretLines(text.split("\n")).includes(true));

const textsOf = (row: Row): string[] => Object.values(row).filter((value) => typeof value === "string");

export const isClean = (row: Row): boolean => !hasSecretIn(textsOf(row));

const cutText = (value: string | number): string | number => (typeof value === "string" && value.length > FIELD_CHARS ? `${value.slice(0, FIELD_CHARS)}…` : value);

const isLong = (row: Row): boolean => textsOf(row).some((text) => text.length > FIELD_CHARS);

/** `rows` without those that hold a secret, each long field then cut: the whole field is judged before it is cut. */
export function judged<T extends Row>(rows: readonly T[]): Judged<T> {
  const clean = rows.filter((row) => isClean(row));
  const short = clean.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, cutText(value)])) as T);
  return { rows: short, hidden: rows.length - clean.length, shortened: clean.filter((row) => isLong(row)).length };
}

/** What `shortened` rows are said as. */
export const shortenedCut = (shortened: number): string[] => (shortened === 0 ? [] : [`${shortened} line(s) were cut to ${FIELD_CHARS} characters`]);
