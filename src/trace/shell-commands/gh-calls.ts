import { existsSync, readFileSync, statSync } from "node:fs";

import { parseLine } from "../../gh-ledger/parse-ledger.ts";
import { callerScript } from "../../gh-ledger/top-callers.ts";
import { fingerprint, HEAD_BYTES, planRead } from "../ingest/ingest-state.ts";
import type { FileState } from "../ingest/ingest-state.types.ts";
import type { TraceEvent } from "../store.ts";
import { keyableCalls, turnFollowing } from "../store/index-queries.ts";
import type { CallSummary, CallTotals, GhCallLinesInput, GhCallsInput, GhCallsReport, GhCallsResult, IngestRun, LedgerCalls, LedgerRead, LedgerSink, StateAfterRead, TurnLookup } from "./gh-calls.types.ts";

const MS_PER_SECOND = 1000;
/** A second's lines are read together or not at all: a line is written when its call finishes, and identical lines of one second are told apart by their order, which a read that ended between them would break. */
const SETTLE_MS = 2 * MS_PER_SECOND;
const ID_HASH_CHARS = 16;
const NEWLINE = 0x0a;
const NO_CARRY = { session: null, owner: null, lastAt: null, used: [] };
const TOP_UNKEYED = 5;
/**
 * What `keyed` decides, so a record that is keyed again starts from none of it. The last two fields belong to the retired time rule: a record written before it still carries them, so keying clears them.
 */
const PLACEMENT = ["session", "row", "pr", "repo", "rows", "prs", "keyedBy", "unkeyed", "candidates", "viaShell"];

/**
 * Ingest the ledgers, and key. The new calls go to the store as ONE batch together with the stored calls that wait and can be keyed now: a turn of their session has been ingested since (a message is held
 * back for five minutes). A call keyed once is not asked again. Only those lines are read and written, so every run does it. The state returned is to be saved AFTER the write. A ledger that cannot be
 * read is listed, never skipped quietly; one that is absent (an account that never called) is listed apart. The ledgers are written by the gh wrapper in each account's config directory and are only read here.
 * @param options what to ingest, and where
 * @param options.ledgers the ledger files to read
 * @param options.index the store's index
 * @param options.state the saved ingest state, per ledger file
 * @param options.now the current time, in milliseconds
 */
export function ingestGhCalls({ ledgers, index, state, now }: GhCallsInput): GhCallsResult {
  const files = { ...state.files };
  const report: GhCallsReport = { read: 0, unchanged: 0, absent: [], failed: [], calls: 0, skippedLines: 0, heldBack: 0, bytes: 0, reread: [], added: 0, rekeyed: 0 };
  const batch: Map<string, TraceEvent> = new Map(keyableCalls(index).map((call) => [call.id, call]));
  const run: IngestRun = { state, now, batch, report, files };
  for (const file of ledgers) ingestOne(file, run);
  const calls = index.locked((view) => keyedBy(batch.values().toArray(), (session, at) => turnFollowing(view, session, at)));
  const { added, superseded } = index.upsert(calls);
  return { report: { ...report, added, rekeyed: superseded }, state: { ...state, files } };
}

function ingestOne(file: string, run: IngestRun): void {
  if (!existsSync(file)) {
    run.report.absent.push(file);
    return;
  }
  ingestFile(file, run);
}

function ingestFile(file: string, run: IngestRun): void {
  try {
    const next = ingestLedger({ file, entry: run.state.files[file], now: run.now }, { batch: run.batch, report: run.report });
    Object.assign(run.files, { [file]: next ?? run.files[file] });
  } catch (error) {
    run.report.failed.push(`${file}: ${(error as Error).message}`);
  }
}

function ingestLedger(asked: Parameters<typeof readLedger>[0], { batch, report }: LedgerSink): FileState | null {
  const done = readLedger(asked);
  if (!done) {
    Object.assign(report, { unchanged: report.unchanged + 1 });
    return null;
  }
  const { calls, skipped } = callsOfLedgerText(done.text);
  for (const call of calls) batch.set(call.id, call);
  Object.assign(report, { read: report.read + 1, calls: report.calls + calls.length, skippedLines: report.skippedLines + skipped, heldBack: report.heldBack + done.heldBack, bytes: report.bytes + done.bytes });
  if (done.reread) report.reread.push(`${asked.file}: ${done.reread}`);
  return done.next;
}

/**
 * Read one ledger from where the state says to; `null` when nothing is to be read. The file is read whole (it is bounded at 2 MiB) and parsed from the offset, up to the last whole line that is
 * older than `SETTLE_MS`: the lines after it are left for the next run and counted in `heldBack`. Past 2 MiB a ledger keeps only its newest half, so a call older than that is gone: the store must read it on
 * every run, not only when a report wants it. A trim reads as a shrink and the file is read again from byte 0, which is safe because a record's id is made of its line, not its position.
 * @param asked the ledger to read, and the state it was last read to
 * @param asked.file the ledger's path
 * @param asked.entry the state saved by the last read, if any
 * @param asked.now the current time, in milliseconds
 */
function readLedger({ file, entry, now }: LedgerRead) {
  const stat = statSync(file);
  const bytes = readFileSync(file);
  const plan = planRead({ entry, stat: { size: bytes.length, mtimeMs: stat.mtimeMs }, now, headMatches: () => !entry || fingerprint(bytes.subarray(0, entry.headBytes)) === entry.headHash });
  if (plan.action === "skip") return null;
  const start = entry && plan.action === "resume" ? entry.offset : 0;
  const { settled, heldBack, settleAt } = holdBackUnsettled(wholeLinesFrom(bytes, start), now);
  const text = settled.map((line) => `${line}\n`).join("");
  const consumed = Buffer.byteLength(text);
  const next = stateAfterRead({ bytes, stat, entry, now, start, consumed, settleAt });
  return { text, next, heldBack, reread: plan.reason, bytes: consumed };
}

function wholeLinesFrom(bytes: Buffer, start: number): string[] {
  return bytes.subarray(start, bytes.lastIndexOf(NEWLINE) + 1).toString("utf8").split("\n").slice(0, -1);
}

function stateAfterRead({ bytes, stat, entry, now, start, consumed, settleAt }: StateAfterRead): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, consumed)) : null;
  return {
    offset: start + consumed, size: bytes.length, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt, carry: NO_CARRY,
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  };
}

/**
 * Splits the lines into those settled and those held back. A quiet ledger is read again from `settleAt`, the time its newest held line settles.
 * @param lines the ledger's whole lines, oldest first
 * @param now the current time, in milliseconds
 */
function holdBackUnsettled(lines: string[], now: number) {
  let kept = lines.length;
  while (kept > 0 && timeOfLine(lines[kept - 1]) > now - SETTLE_MS) kept -= 1;
  const heldBack = lines.length - kept;
  const settleAt = heldBack > 0 ? timeOfLine(lines.at(-1) as string) + SETTLE_MS : null;
  return { settled: lines.slice(0, kept), heldBack, settleAt };
}

function timeOfLine(line: string) {
  return Date.parse(parseLine(line)?.time ?? "");
}

/**
 * The records of one read of a ledger's lines, not yet keyed, and how many lines were no call (a half line left by a trim or a crash is skipped as `parseLine` skips it, never guessed at). A
 * record's id is made of the line and of how many identical lines (one call, three times, one second) came before it, so three identical calls are three records and a line read again is the
 * record already held.
 * @param text the ledger's lines, read as one string, one call per line
 */
export function callsOfLedgerText(text: string): LedgerCalls {
  const seen: Map<string, number> = new Map();
  const calls: TraceEvent[] = [];
  let skipped = 0;
  const lines = text.split("\n").filter((each) => each !== "");
  for (const line of lines) {
    const entry = parseLine(line);
    if (entry === null) skipped += 1;
    else calls.push(callOf(entry, line, countOccurrence(seen, line)));
  }
  return { calls, skipped };
}

function countOccurrence(seen: Map<string, number>, line: string) {
  const before = seen.get(line) ?? 0;
  seen.set(line, before + 1);
  return before;
}

function callOf(entry: NonNullable<ReturnType<typeof parseLine>>, line: string, nth: number): TraceEvent {
  return {
    id: `gh-call:${fingerprint(Buffer.from(line)).slice(0, ID_HASH_CHARS)}:${nth}`, kind: "gh_call", source: "gh-ledger", at: Date.parse(entry.time), session: "gh-ledger", row: null, pr: null, repo: null,
    cause: null, causeKey: null, wakeId: null, account: entry.account, resource: entry.resource, cost: entry.cost ?? undefined, exit: entry.status, command: entry.command, workspace: entry.workspace,
    script: callerScript(entry.caller), ...(entry.sessionId && { sessionId: entry.sessionId }), keyedBy: "none",
  };
}

/**
 * Put the keys on records, from the turns among `events`. A call whose line names a session is keyed to that session's next turn and so to its ROW, which `eventsForRow` finds; every other call is `session: "gh-ledger"`
 * with no row and says why (`unkeyed`): `script` for a line with no id, `no-turn` for one whose session has no later turn in `events` (yet).
 * A call is keyed only by the session id on its line, never by time: a unit's calls on whichever session happened to be waiting would be a guess, and a call must be a measurement or it is unkeyed.
 * @param calls the calls not yet keyed
 * @param events the store's events, where the turns are found
 */
export function keyed(calls: TraceEvent[], events: TraceEvent[]): TraceEvent[] {
  const turns = turnsByTranscript(events);
  return keyedBy(calls, (session, at) => turnAfter(turns.get(session) ?? [], at));
}

/** {@link keyed} for `calls`, with the turn that follows each looked up by `following`: among the events read, or in the store's index. */
function keyedBy(calls: TraceEvent[], following: TurnLookup): TraceEvent[] {
  return calls.map((call) => {
    const bare = { ...call };
    for (const field of PLACEMENT) Reflect.deleteProperty(bare, field);
    const turn = call.sessionId ? following(call.sessionId, call.at) : undefined;
    if (!turn) return { ...bare, session: "gh-ledger", row: null, pr: null, repo: null, keyedBy: "none", unkeyed: call.sessionId ? "no-turn" : "script" };
    return { ...bare, session: turn.session, row: turn.row, pr: turn.pr, repo: turn.repo, ...(turn.rows && { rows: turn.rows }), ...(turn.prs && { prs: turn.prs }), keyedBy: "session" as const };
  });
}

/**
 * Each transcript's turns, by its id, oldest first: what a call's session id is looked up in.
 * @param events the store's events, of every kind
 */
export function turnsByTranscript(events: TraceEvent[]): Map<string, TraceEvent[]> {
  const byTranscript: Map<string, TraceEvent[]> = new Map();
  for (const event of events) if (event.kind === "turn" && event.transcript) byTranscript.set(event.transcript, [...(byTranscript.get(event.transcript) ?? []), event]);
  for (const turns of byTranscript.values()) turns.sort((a, b) => a.at - b.at);
  return byTranscript;
}

/**
 * The turn that FOLLOWS a call: the first of `turns` (oldest first) that ended in a later second than the call's. The ledger's time is to the second, so a call logged at 10:00:20 finished at some point in 10:00:20.xxx, and
 * the turn that ISSUED it ended before it began, so it is in that second or earlier: starting from the next second can never pick it. The cost is a following turn that ended inside the same second, which is skipped for
 * the one after it, in the same wake and so on the same row.
 * @param turns the transcript's turns, oldest first
 * @param at the call's time, in milliseconds
 */
function turnAfter(turns: TraceEvent[], at: number) {
  const from = at + MS_PER_SECOND;
  let low = 0;
  let high = turns.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (turns[middle].at < from) low = middle + 1;
    else high = middle;
  }
  return turns[low];
}

/**
 * A call's GraphQL points: what its response carried, else ONE for a call known (`graphql`) or inferred (`graphql?`) to spend that pool: the floor `../../gh-ledger.ts` reads it with
 * @param call the call's record
 */
const pointsOf = (call: TraceEvent) => call.cost ?? (call.resource?.startsWith("graphql") ? 1 : 0);

const summaryText = (s: ReturnType<typeof summarize>) => `${s.calls} calls: ${s.graphql} on the GraphQL pool = ${s.points} points (${s.read} read from responses, ${s.floorCalls} calls FLOOR at 1 point each because the response carried no cost; `
  + `${s.inferredPool} of the pool assignments only inferred, \`graphql?\`), ${s.core} on core, ${s.other} other`;

const NO_CALLS: CallSummary = { calls: 0, graphql: 0, core: 0, other: 0, points: 0, read: 0, floorCalls: 0, inferredPool: 0 };

/**
 * The calls' own account of themselves: how many, which pool, and how many points were READ from a response against how many are the floor of one per call whose response carried none.
 * @param calls the calls to count
 */
export function summarize(calls: TraceEvent[]): CallSummary {
  let summary = NO_CALLS;
  for (const call of calls) summary = addCall(summary, call);
  return summary;
}

/** `summary` with `call` counted in it. */
function addCall(summary: CallSummary, call: TraceEvent): CallSummary {
  const counted = { ...summary, calls: summary.calls + 1 };
  if (call.resource?.startsWith("graphql")) return addGraphqlCall(counted, call);
  if (call.resource === "core") return { ...counted, core: counted.core + 1 };
  return { ...counted, other: counted.other + 1 };
}

function addGraphqlCall(summary: CallSummary, call: TraceEvent): CallSummary {
  return { ...summary, graphql: summary.graphql + 1, points: summary.points + pointsOf(call), read: summary.read + (call.cost ?? 0),
    floorCalls: summary.floorCalls + Number(call.cost === undefined), inferredPool: summary.inferredPool + Number(call.resource === "graphql?") };
}

/** The totals of no call. */
export const emptyCallTotals = (): CallTotals => ({ all: 0, script: 0, noTurn: 0, unkeyed: NO_CALLS, callers: new Map(), accountsSince: new Map() });

/**
 * The totals of the store's calls with one more event counted; any other kind of event is left out.
 * @param totals the totals so far, whose maps are added to
 * @param event an event of the store
 * @returns the totals with it
 */
export function countHeldCall(totals: CallTotals, event: TraceEvent): CallTotals {
  if (event.kind !== "gh_call") return totals;
  const account = event.account ?? "?";
  totals.accountsSince.set(account, Math.min(totals.accountsSince.get(account) ?? Infinity, event.at));
  const counted = { ...totals, all: totals.all + 1 };
  return event.keyedBy === "none" ? countUnkeyed(counted, event) : counted;
}

function countUnkeyed(totals: CallTotals, call: TraceEvent): CallTotals {
  const caller = `${call.account} ${call.script}`;
  totals.callers.set(caller, addCall(totals.callers.get(caller) ?? NO_CALLS, call));
  return { ...totals, unkeyed: addCall(totals.unkeyed, call), script: totals.script + Number(call.unkeyed === "script"), noTurn: totals.noTurn + Number(call.unkeyed === "no-turn") };
}

/**
 * The `gh` call half of a report: the calls keyed to this row and the points they spent, then every call the store holds that is keyed to NO row, listed apart and never dropped, then from when the store
 * holds calls. `held` is the totals of every call of the store; `events` are the row's.
 */
export function ghCallLines({ events, held }: GhCallLinesInput): string[] {
  const rowCalls = events.filter((event) => event.kind === "gh_call");
  const out = [`GH CALLS keyed to this row (by the session id on the line; a LOWER BOUND, because a call with no id, from a unit or from before the wrapper wrote one, is keyed to no row): ${rowCalls.length === 0 ? "none" : summaryText(summarize(rowCalls))}`];
  if (!held) return out;
  out.push(...unkeyedLines(held),
    "GH CALLS HELD, per account (the earliest call the store holds; a ledger keeps 2 MiB, the newest half past it, so a call older than that is GONE):", ...heldFromLines(held.accountsSince));
  return out;
}

function unkeyedLines({ all, script, noTurn, unkeyed, callers }: CallTotals): string[] {
  const lines = [`GH CALLS KEYED TO NO ROW, listed apart (${all - unkeyed.calls} of the store's ${all} are keyed): ${unkeyed.calls === 0 ? "none" : summaryText(unkeyed)}`,
    `  because: ${script} carry no session id (a unit or script, or written before the wrapper named its session); ${noTurn} name a session the store holds no later turn of yet`];
  if (unkeyed.calls > 0) lines.push("  the callers spending most of them, by account and script:", ...topCallers(callers));
  return lines;
}

/** The calls of no row of each of the `callers` (an account and script), ranked by points then calls: who burns the pool. */
function topCallers(callers: CallTotals["callers"]) {
  return [...callers].map(([caller, summary]) => ({ caller, ...summary })).toSorted((a, b) => b.points - a.points || b.calls - a.calls).slice(0, TOP_UNKEYED)
    .map((top) => `    ${String(top.points).padStart(7)} pts ${String(top.calls).padStart(6)} calls  ${top.caller}`);
}

/**
 * An instant as ISO text, to the minute, without its seconds.
 * @param ms the instant, in milliseconds
 */
const iso = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);

/**
 * The earliest call per account the store holds: a ledger is bounded, so a call older than its trim is gone and an absence before it is not "nothing was called".
 * @param accountsSince the time of each account's earliest call
 */
function heldFromLines(accountsSince: CallTotals["accountsSince"]) {
  return [...accountsSince].toSorted(([, a], [, b]) => a - b).map(([account, at]) => `  ${account.padEnd(22)} held from ${iso(at)}Z`);
}

/**
 * The ledger half of the ingest footer.
 * @param report the ledger counts of one ingest
 */
export function ghIngestLines(report: GhCallsReport) {
  const lines = [`gh ledgers: ${report.read} read (${report.bytes} bytes parsed; ${report.unchanged} unchanged since the last run), ${report.calls} calls, ${report.skippedLines} lines skipped as no call, `
    + `${report.heldBack} lines of the last 2 s held back to the next run, ${report.added} new to the store, ${report.rekeyed} re-keyed or corrected`];
  for (const file of report.absent) lines.push(`  no ledger at ${file}: that account has made no call through the wrapper`);
  for (const file of report.failed) lines.push(`  failed: ${file}`);
  for (const reason of report.reread) lines.push(`  read again from byte 0: ${reason}`);
  return lines;
}
