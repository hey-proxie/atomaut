import { existsSync } from "node:fs";

import type { FileState } from "../ingest/ingest-state.types.ts";
import type { TraceEvent } from "../store.ts";
import { keyableCalls, turnFollowing } from "../store/index-queries.ts";
import { MS_PER_SECOND } from "../trace-time.ts";
import type { GhCallsInput, GhCallsReport, GhCallsResult, IngestRun, LedgerSink, TurnLookup } from "./gh-calls.types.ts";
import { callsOfLedgerText,readLedger } from "./gh-calls/ledger-read.ts";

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
