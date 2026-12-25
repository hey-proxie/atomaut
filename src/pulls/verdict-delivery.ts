import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { IDLE_STATUSES } from "../claims/idle-claimant.ts";
import type { Agent } from "../claims/idle-claimant.types.ts";
import { headMatches, verdictAtHead, verdictBearers } from "../review/review-verdict.ts";
import { conflictStateOf, CONFLICT_STATE } from "../work-gate/pr-state.ts";
import { pullRequestFieldsOf } from "../ticket-port/pull-request-fields.ts";

export const VERDICT_LEDGER_FILE = "verdict-written.json";

export type Verdict = "convinced" | "not-convinced";
/** One verdict block a pane shows, as the record keeps it: who wrote it, for which pull request and head, and the word, and the time it was first seen. */
export type WrittenVerdict = { session: string; pr: number; head: string; verdict: Verdict; seenAt: number };
export type VerdictLedger = Record<string, WrittenVerdict>;

/**
 * The key of a written verdict: one per reviewer and head, as `postedOutside` keys them.
 * @param written the reviewer's session and the head its verdict is at
 * @param written.session the reviewer's session
 * @param written.head the head the verdict is at
 */
export const ledgerKey = ({ session, head }: { session: string; head: string }): string => `${session}@${head}`;

/** What GitHub says of one pull request, or `null` when the read was refused. */
export type PullRead = { open: boolean; head: string; comments: any[]; reviews: any[] } | null;

/**
 * Wake's side: record the verdict blocks the outside panes show this tick, read bulleted, so the signal sees the block the strict reader misses. A tick that wrote nothing and has no record does not create one.
 * Never throws to the caller's tick: a record that cannot be written is one line for the log, and the verdict is still posted.
 * @param options the directory of the record, the verdicts written this tick, and the time
 * @param options.dir the state directory the record is kept in
 * @param options.written the verdict blocks the panes show this tick
 * @param options.now the time of the tick
 */
export function recordWrittenVerdicts({ dir, written, now }: { dir: string; written: Omit<WrittenVerdict, "seenAt">[]; now: number; }): string | null {
  if (written.length === 0) return null;
  return recordOrExplain({ dir, written, now });
}

function recordOrExplain({ dir, written, now }: { dir: string; written: Omit<WrittenVerdict, "seenAt">[]; now: number; }): string | null {
  try {
    recordSeenVerdicts({ dir, written, now });
    return null;
  } catch (error) {
    return `verdict-written not recorded (${String((error as Error).message).split("\n")[0]})`;
  }
}

function recordSeenVerdicts({ dir, written, now }: { dir: string; written: Omit<WrittenVerdict, "seenAt">[]; now: number; }): void {
  const before = readLedgerFile(dir);
  const after = withWrittenVerdicts(before, written, now);
  if (Object.keys(after).length !== Object.keys(before).length) writeLedgerFile(dir, after);
}

/**
 * Write the record through a rename, so a killed tick leaves the old record whole (`realCanaryIo`'s rule).
 * @param dir the state directory the record is kept in
 * @param ledger the record to write
 */
function writeLedgerFile(dir: string, ledger: VerdictLedger): void {
  const path = join(dir, VERDICT_LEDGER_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(ledger, null, 1)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * The record as the file holds it, or an empty one when the file is not there yet.
 * @param dir the state directory the record is kept in
 */
function readLedgerFile(dir: string): VerdictLedger {
  const path = join(dir, VERDICT_LEDGER_FILE);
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
    if (!(key in next)) next[key] = { ...verdict, seenAt: now };
  }
  return next;
}

/**
 * The gate's side, flag-gated: with `reviews.verdictDelivery` OFF nothing is read and the answer is `null` (unread), so the canary keeps its clocks and
 * trips nothing. A write that fails is unread too, and never throws to the tick.
 * @param options whether the flag is on, the record's directory, and the pull request reader
 * @param options.on whether `reviews.verdictDelivery` is on
 * @param options.dir the state directory the record is kept in
 * @param options.pull reads a pull request from GitHub, or `null` when refused
 */
export function verdictUndeliveredNow({ on, dir, pull }: { on: boolean; dir: string; pull: (pr: number) => PullRead; }): number[] | null {
  if (!on) return null;
  return reconcileOrUnread({ dir, pull });
}

function reconcileOrUnread({ dir, pull }: { dir: string; pull: (pr: number) => PullRead; }): number[] | null {
  try {
    return reconcileLedgerNow({ dir, pull });
  } catch {
    return null;
  }
}

/**
 * THE GATE'S SIDE, once a tick: read the record, reconcile it against GitHub through `pull` (one read per pull request the record names), and write back
 * what is still undelivered. Returns the times the undelivered verdicts were written, or `null` when the record or any pull request could not be read.
 * The canary raises an undelivered verdict 15 minutes after its `seenAt`.
 * @param options the state directory and the pull request reader
 * @param options.dir the state directory the record is kept in
 * @param options.pull reads a pull request from GitHub, or `null` when refused
 */
export function reconcileLedgerNow({ dir, pull }: { dir: string; pull: (pr: number) => PullRead; }): number[] | null {
  const ledger = readLedgerOrNull(dir);
  if (ledger === null) return null;
  if (Object.keys(ledger).length === 0) return [];
  const reconciled = reconcileVerdictLedger(ledger, pullsNamedBy({ ledger, pull }));
  if (reconciled.undelivered === null) return null;
  if (Object.keys(reconciled.ledger).length !== Object.keys(ledger).length) writeLedgerFile(dir, reconciled.ledger);
  return reconciled.undelivered;
}

function readLedgerOrNull(dir: string): VerdictLedger | null {
  try {
    return readLedgerFile(dir);
  } catch {
    return null;
  }
}

function pullsNamedBy({ ledger, pull }: { ledger: VerdictLedger; pull: (pr: number) => PullRead; }): Map<number, PullRead | undefined> {
  const pulls = new Map<number, PullRead | undefined>();
  for (const written of Object.values(ledger)) if (!pulls.has(written.pr)) pulls.set(written.pr, pull(written.pr));
  return pulls;
}

/**
 * THE RECORD AGAINST GITHUB. A written verdict is DELIVERED when the newest verdict at its head is of its word (wherever it was posted: the door, a
 * reviewer's own comment, or another reviewer's); it is DONE WITH when its pull request is no longer open or its head has moved on. What remains is
 * UNDELIVERED, and `undelivered` is the time each was first written. A refused read of any pull request the record names is `null`: nothing is said of it.
 * PURE.
 * @param ledger the record as it is
 * @param pulls the pull request read for each pull request the record names
 */
export function reconcileVerdictLedger(ledger: VerdictLedger, pulls: ReadonlyMap<number, PullRead | undefined>): { ledger: VerdictLedger; undelivered: number[] | null } {
  const kept: VerdictLedger = {};
  const undelivered: number[] = [];
  for (const [key, written] of Object.entries(ledger)) {
    if (isRefusedIn(pulls, written)) return { ledger, undelivered: null };
    if (isUndeliveredIn(pulls, written)) {
      kept[key] = written;
      undelivered.push(written.seenAt);
    }
  }
  return { ledger: kept, undelivered };
}

function isRefusedIn(pulls: ReadonlyMap<number, PullRead | undefined>, written: WrittenVerdict): boolean {
  const pull = pulls.get(written.pr);
  return pull === undefined || pull === null;
}

function isUndeliveredIn(pulls: ReadonlyMap<number, PullRead | undefined>, written: WrittenVerdict): boolean {
  const pull = pulls.get(written.pr);
  if (pull === undefined || pull === null) return false;
  if (!pull.open || !headMatches(written.head, pull.head)) return false;
  const at = verdictAtHead({ comments: verdictBearers({ comments: pull.comments, reviews: pull.reviews }), head: written.head });
  return at.verdict !== written.verdict;
}

/**
 * The conflicting pull requests whose owner is idle, read only while `reviews.verdictDelivery` is ON; `null` when it is OFF or the pull requests are unread.
 * Its clock is the canary's own memo, as `approved-unqueued`'s is.
 * @param options whether the flag is on, and what is read
 * @param options.on whether `reviews.verdictDelivery` is on
 * @param options.prs the open pull requests, or `null` when unread
 * @param options.agents the seat listing, or `null` when herdr was not asked
 * @param options.ownerOf the pane that owns a pull request
 */
export function conflictingIdleNow({ on, prs, agents, ownerOf }: { on: boolean; prs: any[] | null; agents: Agent[] | null; ownerOf: (pr: any) => { session: string | null }; }): number[] | null {
  return on && prs !== null ? conflictingIdlePrs({ prs, agents, ownerOf }) : null;
}

/**
 * THE CONFLICTING PULL REQUESTS WHOSE OWNER'S PANE IS IDLE, by number. An owner that is not in the listing is not counted (that is `owner-gone`'s
 * question, not this one's). `agents` is `null` when herdr was not asked, and the answer is `null`: unread, not none. PURE.
 * @param options the pull requests, the seat listing and the owner lookup
 * @param options.prs the open pull requests
 * @param options.agents the seat listing, or `null` when herdr was not asked
 * @param options.ownerOf the pane that owns a pull request
 */
export function conflictingIdlePrs({ prs, agents, ownerOf }: { prs: any[]; agents: Agent[] | null; ownerOf: (pr: any) => { session: string | null }; }): number[] | null {
  if (agents === null) return null;
  return prs
    .filter((pr) => conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING)
    .filter((pr) => {
      const session = ownerOf(pr).session;
      const status = session === null ? null : agents.find((agent) => agent.label === session)?.status ?? null;
      return status !== null && IDLE_STATUSES.includes(status);
    })
    .map((pr) => Number(pr.number));
}

/**
 * The state, the head and the verdict-bearing fields of a pull request through the ticket port, or `null` when the read was refused.
 * @param run the command runner the ticket port reads through
 * @param repo the repository the pull requests are of
 */
export function pullReadOf(run: (args: string[]) => string, repo: string): (pr: number) => PullRead {
  return (pr) => {
    const raw = pullRequestFieldsOf({ repo, number: pr, fields: "state,headRefOid,comments,reviews", run });
    if (raw === null) return null;
    return { open: raw.state === "OPEN", head: String(raw.headRefOid ?? ""), comments: raw.comments ?? [], reviews: raw.reviews ?? [] };
  };
}
