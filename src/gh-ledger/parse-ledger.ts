// @ts-check
/**
 * TURN LEDGER TEXT INTO ENTRIES (#3466). `plugins/github/wrapper/gh` WRITES the ledger (one TAB-separated line per call, shell, so a call pays no node start-up and the wrapper has
 * no dependency on where this checkout lives); this folder reads it, `pool-alarms.ts` appends its incident lines to it, and this file is where a line is read back.
 */

/**
 * `sessionId` is the 9th field, the id of the session that made the call (`plugins/github/wrapper/gh`, #3589); a line from before it has 8 fields and NO `sessionId` key, so it reads to the same entry it always did.
 * `cache` is the 10th field, raw: `-` for a call the read cache did not look at, the verdict for a read it did (`verdictOf`), and NO key on a line from before it.
 * (agent-org#1395) `used` and `reset` are the 11th and 12th: the pool's own counter after the call (`X-Ratelimit-Used`, `X-Ratelimit-Reset` as an epoch), and NO key on a
 * line that did not read it. `settled` is set by `settle`, never by a parse: `read` says `cost` is what the pool's counter moved over this call and was read, `shared`
 * that `cost` is this call's share of a movement that covered several, which is an inference. `unplaced` is a movement no call in the ledger accounts for.
 * (agent-org#1420) `moved` is set by `settle` on the reading that closed a movement: the whole of what the counter moved since its window's last reading, placed or not,
 * which is what the hourly rollup keeps as the hour's counter.
 */
export type LedgerEntry = {time: string, account: string, resource: string, cost: number | null, status: number, command: string, query?: string, workspace: string, caller: string, sessionId?: string, cache?: string, used?: number, reset?: number, settled?: "read" | "shared", unplaced?: number, moved?: number};

const FIELDS = 8;
const NO_SESSION = "-";

/** A ledger field with nothing to say. */
export const NONE = "-";
export const HOUR_MS = 3_600_000;

/** (agent-org#1618) `plugins/github/wrapper/gh` widens the command of an `api graphql` call with the name of the read (`api graphql repository.issue.closedByPullRequestsReferences`); a line from before it says `api graphql` and no more. */
const GRAPHQL_QUERY = /^api graphql (\S+)$/;

/** @param text @returns {LedgerEntry[]} */
export function parseLedger(text: string): LedgerEntry[] {
  return text.split("\n").map(parseLine).filter((e) => e !== null);
}

/**
 * One ledger line, or null for a line that is not one (a half line left by a trim or a crash is skipped, never guessed at).
 * @param line @returns {LedgerEntry | null}
 */
export function parseLine(line: string): LedgerEntry | null {
  const fields = line.split("\t");
  if (fields.length < FIELDS || !/^\d{4}-\d\d-\d\dT/.test(fields[0])) return null;
  const status = Number(fields[4]);
  if (!Number.isInteger(status)) return null;
  return entryFrom(fields, status);
}

function entryFrom(fields: string[], status: number): LedgerEntry {
  const sessionId = fields.length > FIELDS ? fields[FIELDS] : NO_SESSION;
  const shaped = endsWithCounter(fields);
  const cache = cacheText({ fields, shaped });
  const query = GRAPHQL_QUERY.exec(fields[5])?.[1];
  const counter = countedTail({ fields, shaped });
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
function endsWithCounter(fields: string[]): boolean {
  const counter = /^(\d+|-)$/;
  return fields.length >= FIELDS + 4 && counter.test(fields[fields.length - 2]) && counter.test(fields[fields.length - 1]);
}

/**
 * A line's cache text: everything after the 9th field is the 10th, so a tab inside it leaves a field `verdictOf` refuses rather than shifting the ones before it; the counter's two fields are
 * taken off the end first when the line ends with them. `undefined` for a line with no tenth field. PURE.
 * @param cache what is cached
 * @param cache.fields the line's tab-separated fields
 * @param cache.shaped whether the line ends with the pool's counter
 */
function cacheText({ fields, shaped }: { fields: string[]; shaped: boolean; }): string | undefined {
  return fields.length > FIELDS + 1 ? fields.slice(FIELDS + 1, shaped ? -2 : undefined).join("\t") : undefined;
}

/**
 * The pool's counter a ledger line ends with: its last two fields when both are digits, else `null`. PURE.
 * @param counter what is counted
 * @param counter.fields the line's tab-separated fields
 * @param counter.shaped whether the line ends with the counter's two fields
 */
function countedTail({ fields, shaped }: { fields: string[]; shaped: boolean; }): { used: number; reset: number } | null {
  if (!shaped) return null;
  if (!/^\d+$/.test(fields[fields.length - 2]) || !/^\d+$/.test(fields[fields.length - 1])) return null;
  return { used: Number(fields[fields.length - 2]), reset: Number(fields[fields.length - 1]) };
}
