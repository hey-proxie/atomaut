// @ts-check
/**
 * TURN LEDGER TEXT INTO ENTRIES (#3466). `plugins/github/wrapper/gh` WRITES the ledger (one TAB-separated line per call, shell, so a call pays no node start-up and the wrapper has
 * no dependency on where this checkout lives); this folder reads it, `pool-alarms.ts` appends its incident lines to it, and this file is where a line is read back.
 */

import type { LedgerEntry } from "./index.types.ts";
import type { LedgerCounter, LedgerLine } from "./parse-ledger.types.ts";

const FIELDS = 8;
const NO_SESSION = "-";

/** A ledger field with nothing to say. */
export const NONE = "-";
export const HOUR_MS = 3_600_000;

/** (agent-org#1618) `plugins/github/wrapper/gh` widens the command of an `api graphql` call with the name of the read (`api graphql repository.issue.closedByPullRequestsReferences`); a line from before it says `api graphql` and no more. */
const GRAPHQL_QUERY = /^api graphql (\S+)$/;

/** @param text @returns {LedgerEntry[]} */
export function parseLedger(text: string): LedgerEntry[] {
  return text.split("\n").map(parseLine).filter((entry) => entry !== null);
}

/**
 * One ledger line, or null for a line that is not one (a half line left by a trim or a crash is skipped, never guessed at).
 * @param line @returns {LedgerEntry | null}
 */
export function parseLine(line: string): LedgerEntry | null {
  const fields = line.split("\t");
  if (fields.length < FIELDS || !/^\d{4}-\d\d-\d\dT/.test(fields[0])) return null;
  const status = Number(fields[4]);
  if (!Number.isSafeInteger(status)) return null;
  return entryFrom(fields, status);
}

function entryFrom(fields: string[], status: number): LedgerEntry {
  const sessionId = fields.length > FIELDS ? fields[FIELDS] : NO_SESSION;
  const isShaped = hasCounterEnding(fields);
  const cache = cacheText({ fields, shaped: isShaped });
  const query = GRAPHQL_QUERY.exec(fields[5])?.[1];
  const counter = countedTail({ fields, shaped: isShaped });
  return { time: fields[0], account: fields[1], resource: fields[2], cost: fields[3] === "" ? null : Number(fields[3]), status,
    command: fields[5], ...(query === undefined ? {} : { query }), workspace: fields[6], caller: fields[FIELDS - 1], ...(sessionId === NO_SESSION || sessionId === "" ? {} : { sessionId }),
    ...(cache === undefined ? {} : { cache }),
    ...(counter === null ? {} : counter) };
}

/**
 * Whether a ledger line ends with the pool's counter: (agent-org#1395) a line of twelve or more fields ends in the pool's counter, so its last two fields are the counter's -- `-` is a call
 * that could not say, and still marks the two fields as the counter's. PURE.
 * @param fields the line's tab-separated fields
 */
function hasCounterEnding(fields: string[]): boolean {
  const counter = /^(\d+|-)$/;
  return fields.length >= FIELDS + 4 && counter.test(fields.at(-2) ?? "") && counter.test(fields.at(-1) ?? "");
}

/**
 * A line's cache text: everything after the 9th field is the 10th, so a tab inside it leaves a field `verdictOf` refuses rather than shifting the ones before it; the counter's two fields are
 * taken off the end first when the line ends with them. `undefined` for a line with no tenth field. PURE.
 * @param cache what is cached
 * @param cache.fields the line's tab-separated fields
 * @param cache.shaped whether the line ends with the pool's counter
 */
function cacheText({ fields, shaped }: LedgerLine): string | undefined {
  return fields.length > FIELDS + 1 ? fields.slice(FIELDS + 1, shaped ? -2 : undefined).join("\t") : undefined;
}

/**
 * The pool's counter a ledger line ends with: its last two fields when both are digits, else `null`. PURE.
 * @param counter what is counted
 * @param counter.fields the line's tab-separated fields
 * @param counter.shaped whether the line ends with the counter's two fields
 */
function countedTail({ fields, shaped }: LedgerLine): LedgerCounter | null {
  if (!shaped || !/^\d+$/.test(fields.at(-2) ?? "") || !/^\d+$/.test(fields.at(-1) ?? "")) return null;
  return { used: Number(fields.at(-2)), reset: Number(fields.at(-1)) };
}
