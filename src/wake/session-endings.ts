import { readFileSync } from "node:fs";
import { dirname } from "node:path";

import { readTextIfPresent } from "./delivery-ledger.ts";
import type { SpareCycle } from "./fyi-delivery-and-limits.types.ts";

/**
 * The ledger of ended cycles, oldest first. A LINE THAT CANNOT BE PARSED IS A FAILED CYCLE, never a skipped
 * one: this file is what a retirement is argued from, and a corrupt line that vanished from the count would
 * let a run of clean ones bridge a failure nobody could read.
 * An unreadable line carries an empty `rows`, so it reads as a line with an account and not as a legacy one.
 * @param path the cycle ledger's path
 * @param read how the file is read, the real reader by default
 */
export function readSpareCycles(path: string, read: typeof readFileSync = readFileSync): SpareCycle[] {
  const text = readTextIfPresent(path, read);
  if (text === null) return [];
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => parseSpareCycle(line));
}

function parseSpareCycle(line: string): SpareCycle {
  try {
    return (JSON.parse(line) as SpareCycle);
  } catch {
    return { role: "?", row: null, at: 0, clean: false, rows: [], why: `unreadable ledger line: ${line.slice(0, 60)}` };
  }
}

/**
 * Where the instance registry and the cycle ledger live: beside the delivery ledger, with the org's other state.
 * @param ledgerPath the delivery ledger's path
 */
export function sparePathsFrom(ledgerPath: string) {
  return { registry: `${dirname(ledgerPath)}/spare-instances.json`, cycles: `${dirname(ledgerPath)}/spare-cycles` };
}
