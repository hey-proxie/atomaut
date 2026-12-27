import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { LedgerKeyInput, VerdictLedger, WrittenVerdict, WrittenVerdictsRecord } from "./verdict-delivery.types.ts";

export const VERDICT_LEDGER_FILE = "verdict-written.json";

/** A held test file imports this type from this module; it stays here until that file is rewritten. */

/**
 * The key of a written verdict: one per reviewer and head, as `postedOutside` keys them.
 * @param written the reviewer's session and the head its verdict is at
 * @param written.session the reviewer's session
 * @param written.head the head the verdict is at
 */
export const ledgerKey = ({ session, head }: LedgerKeyInput): string => `${session}@${head}`;

/**
 * Wake's side: record the verdict blocks the outside panes show this tick, read bulleted, so the signal sees the block the strict reader misses. A tick that wrote nothing and has no record does not create one.
 * Never throws to the caller's tick: a record that cannot be written is one line for the log, and the verdict is still posted.
 * @param options the directory of the record, the verdicts written this tick, and the time
 * @param options.dir the state directory the record is kept in
 * @param options.written the verdict blocks the panes show this tick
 * @param options.now the time of the tick
 */
export function recordWrittenVerdicts({ dir: directory, written, now }: WrittenVerdictsRecord): string | null {
  if (written.length === 0) return null;
  return recordOrExplain({ dir: directory, written, now });
}

function recordOrExplain({ dir: directory, written, now }: WrittenVerdictsRecord): string | null {
  try {
    recordSeenVerdicts({ dir: directory, written, now });
    return null;
  } catch (error) {
    return `verdict-written not recorded (${String((error as Error).message).split("\n", 1)[0]})`;
  }
}

function recordSeenVerdicts({ dir: directory, written, now }: WrittenVerdictsRecord): void {
  const before = readLedgerFile(directory);
  const after = withWrittenVerdicts(before, written, now);
  if (Object.keys(after).length !== Object.keys(before).length) writeLedgerFile(directory, after);
}

/**
 * Write the record through a rename, so a killed tick leaves the old record whole (`realCanaryIo`'s rule).
 * @param directory the state directory the record is kept in
 * @param ledger the record to write
 */
function writeLedgerFile(directory: string, ledger: VerdictLedger): void {
  const path = join(directory, VERDICT_LEDGER_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(ledger, null, 1)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * The record as the file holds it, or an empty one when the file is not there yet.
 * @param directory the state directory the record is kept in
 */
function readLedgerFile(directory: string): VerdictLedger {
  const path = join(directory, VERDICT_LEDGER_FILE);
  return parseVerdictLedger(existsSync(path) ? readFileSync(path, "utf8") : null);
}

/**
 * A record read wrong would forget a verdict that is owed, so a file that does not parse throws, and the caller reads that as unread.
 * @param text the file's text, or `null` when there is no file
 * @returns the record of a file's text; an absent file is empty, and one that is not an object THROWS.
 */
export function parseVerdictLedger(text: string | null): VerdictLedger {
  if (text === null || text.trim() === "") return {};
  const raw = JSON.parse(text) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${VERDICT_LEDGER_FILE} is not an object of written verdicts`);
  return raw as VerdictLedger;
}

/**
 * The record with every verdict seen now added. A verdict already in the record keeps its first time: the clock starts when it was first written. PURE.
 * @param ledger the record as it is
 * @param written the verdict blocks seen now
 * @param now the time of the tick
 */
export function withWrittenVerdicts(ledger: VerdictLedger, written: Omit<WrittenVerdict, "seenAt">[], now: number): VerdictLedger {
  const next = { ...ledger };
  for (const verdict of written) {
    const key = ledgerKey(verdict);
    if (!Object.hasOwn(next, key)) next[key] = { ...verdict, seenAt: now };
  }
  return next;
}
