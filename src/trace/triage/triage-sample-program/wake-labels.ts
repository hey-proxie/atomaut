/**
 * The labels a wake is given, and the labelled sheets that are read.
 */

import { readFileSync } from "node:fs";

import type { LabelRow,LabelSheet } from "../triage-sample.types.ts";

/** A wake whose ledger line named no cause is its own stratum and never dropped. */
export const NO_CAUSE = "(no cause)";

export const LABELS = Object.freeze(["wake", "digest", "drop"]);

const LABELS_FILE = new URL("../triage-labels-4074.json", import.meta.url);

/**
 * @param file the sheet to read, the frozen #4074 one by default
 * @returns a labelled sheet, the frozen #4074 one by default. REFUSED unless it is whole: a score over a duplicated position, or a row no cause can explain, reads as a score over the sample.
 */
export function loadLabels(file: string | URL = LABELS_FILE): LabelSheet {
  const sheet = JSON.parse(readFileSync(file, "utf8"));
  if (!sheet?.definitions || !Array.isArray(sheet.rows)) throw new Error(`${file} is not a labelled sheet: it needs "definitions" and "rows"`);
  const positions = new Set<number>();
  for (const row of sheet.rows) refuseBadRow(row, positions);
  return sheet;
}

function refuseBadRow(row: LabelRow, positions: Set<number>) {
  if (positions.has(row.position)) throw new Error(`position ${row.position} is labelled twice`);
  positions.add(row.position);
  if (!LABELS.includes(row.label)) throw new Error(`position ${row.position}: label ${JSON.stringify(row.label)} is not one of ${LABELS.join(" | ")}`);
  if (typeof row.cause !== "string" || row.cause === "") throw new Error(`position ${row.position} names no cause: an unreadable row is "${NO_CAUSE}", never blank`);
}
