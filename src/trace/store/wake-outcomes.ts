/**
 * Rules on each wake's outcome (wrote, no-op, escalated, or not told) from its turns, the ledger's gh calls and the sends in its window, and splits the wakes by cause.
 */
import { attempt } from "../../lib/attempt.ts";
import { isShaped } from "../../lib/shaped.ts";
import type { TraceEvent } from "./event-types.ts";
import type { WakeOutcome } from "./index.types.ts";
import { GH_WRITE_VERBS } from "./turn-reading/writes.ts";
import type { CountedHoursInput, Evidence, HourNamer, LoggedSend,OutcomeOfWakeInput, OutcomeRow, OutcomeSplit, OutcomeSplitInput, OutcomeWindow, PromptRecord, Send, SenderOf, SentBy, WakeOutcomesInput, WakeWindowInput } from "./wake-outcomes.types.ts";

const MS_PER_SECOND = 1000;
const HOUR_CHARS = "2026-10-08T13".length;
/** A message is stamped when it ENDS and a ledger line to the second, so a call of the last turn can sit a moment past it. */
const WINDOW_SLACK_MS = 2 * MS_PER_SECOND;
/** A window no later order has closed is final this long after its last turn. */
export const OUTCOME_QUIET_MS = 15 * 60_000;

const LEDGER_WRITES = new Set(["issue", "pr"].flatMap((noun) => [...GH_WRITE_VERBS, "create"].map((verb) => `${noun} ${verb}`)));
/** Calls known to change nothing. `api ...` is NOT here: `gh api <path> -f x=y` is a write and the ledger keeps two words. `auth git-credential` is what `git fetch` and `git push` ask; the push is `repoWrite`'s. */
const LEDGER_READS = new Set(["issue view", "issue list", "issue status", "pr view", "pr list", "pr status", "pr checks", "pr diff", "run view", "run list", "run watch", "repo view",
  "search issues", "search prs", "label list", "release list", "release view", "auth status", "auth git-credential"]);

const SENT_BY = /^Sent to you by `([^`]+)`/;
const SENT_BY_UNKNOWN = /^Sent to you by a caller/;

/**
 * The `prompt:session` sends of the two logs (`prompt-session-direct`, `prompt-session-handoffs`): `from` the sender's session name, or `null` for a caller `prompt:session` could not name. A line of
 * the gate's own (an interruption notice) is no send, and a send to the sender's own session is not an escalation.
 * @param texts the contents of the log files
 */
export function sendsOfLogs(texts: string[]): Send[] {
  return texts.flatMap((text) => text.split("\n")).flatMap(sendsOfLine);
}

function sendsOfLine(line: string): Send[] {
  const parsed = attempt(() => JSON.parse(line));
  if (!parsed.ok || !isLogged(parsed.value)) return [];
  const record = parsed.value;
  const sender = senderOf(record);
  return sender.isSend ? sendOf(sender, record.session) : [];
}

const isLogged = (line: unknown): line is LoggedSend => isShaped<LoggedSend>(line) && typeof line.session === "string";

const isPrompted = (record: LoggedSend): record is LoggedSend & PromptRecord => typeof record.prompt === "string";

function sendOf({ from, at }: SentBy, session: string): Send[] {
  return typeof at === "number" && from !== session ? [{ from, at }] : [];
}

/** Who sent a logged `record` and when, from either log's shape, or that it is no send. */
function senderOf(record: LoggedSend): SenderOf {
  if ("sender" in record) return { isSend: true, from: typeof record.sender === "string" && record.sender !== "" ? record.sender : null, at: record.sentAt };
  return isPrompted(record) ? senderOfPrompt(record) : { isSend: false };
}

function senderOfPrompt({ prompt, queuedAt }: PromptRecord): SenderOf {
  const named = SENT_BY.exec(prompt)?.[1];
  if (named !== undefined) return { isSend: true, from: named, at: queuedAt };
  return SENT_BY_UNKNOWN.test(prompt) ? { isSend: true, from: null, at: queuedAt } : { isSend: false };
}

/**
 * The UTC hour of a time, as the ledger's rollup writes it (`2026-10-08T13`).
 * @param ms the time, in milliseconds since the epoch
 */
export const hourOf = (ms: number) => new Date(ms).toISOString().slice(0, HOUR_CHARS);
const MS_PER_HOUR_OF = 60 * 60 * 1000;

/**
 * The hours the ledger's own count does NOT show the store short of, per ACCOUNT: for each account with a call in the hour, in the store or in the ledger, the ledger has a count for it (the
 * lines still in the file plus `.hourly`, what a trim dropped) and the store holds at least that many. That can prove a shortfall and cannot prove completeness: an hour the store has an
 * account's calls in and the ledger has no count for is short of proof (the file was trimmed before the rollup existed: a small ledger's three lines had vouched for an hour of 696 calls
 * of two other accounts), and a gap INSIDE an hour whose count is met by a surplus elsewhere in it is not seen (measured, 2026-10-09T04: 3,997 stored against 2,315 counted, one ten-minute
 * bucket holding 119 calls against some 900 in the others). `wakeOutcomes` sets the turn's own `gh` commands against the ledger for that.
 * @param seams the ledger's own counts and the store's events the shortfall is judged against
 * @param seams.ledgerCalls calls per `<hour>\t<account>`, from the ledger files and their rollups
 * @param seams.events the store's events, whose `gh_call` lines are the store's own count of calls
 */
export function countedHours({ ledgerCalls, events }: CountedHoursInput): Set<string> {
  return hoursNotShort(ledgerCalls, callsPerHourAndAccount(events));
}

/**
 * {@link countedHours}, from the store's calls already counted (the index keeps the count).
 * @param ledgerCalls calls per `<hour>\t<account>` the ledger says were made
 * @param stored calls per `<hour>\t<account>` the store holds
 * @returns the hours the store is not short of
 */
export function hoursNotShort(ledgerCalls: Map<string, number>, stored: Map<string, number>): Set<string> {
  const hours = new Set([...ledgerCalls.keys(), ...stored.keys()].map((key) => key.split("\t", 1)[0]));
  const short = new Set([...stored].filter(([key, calls]) => calls > 0 && !ledgerCalls.has(key)).map(([key]) => key.split("\t", 1)[0]));
  for (const [key, calls] of ledgerCalls) if ((stored.get(key) ?? 0) < calls) short.add(key.split("\t", 1)[0]);
  return hours.difference(short);
}

function callsPerHourAndAccount(events: TraceEvent[]): Map<string, number> {
  const calls: Map<string, number> = new Map();
  const nameOfHour = rememberedHourNames();
  for (const event of events) {
    if (event.kind === "gh_call") addCall(calls, `${nameOfHour(event.at)}\t${event.account}`);
  }
  return calls;
}

const addCall = (calls: Map<string, number>, key: string) => calls.set(key, (calls.get(key) ?? 0) + 1);

/** `hourOf`, computed once per distinct hour and not once per call: four million calls made it 22 s of every ingest run (A11-514). */
function rememberedHourNames(): HourNamer {
  const hourNames: Map<number, string> = new Map();
  return (ms) => {
    const bucket = Math.floor(ms / MS_PER_HOUR_OF);
    let hour = hourNames.get(bucket);
    if (hour === undefined) hourNames.set(bucket, (hour = hourOf(ms)));
    return hour;
  };
}

const pushTo = (map: Map<string, TraceEvent[]>, key: string, event: TraceEvent) => {
  const held = map.get(key);
  if (held) held.push(event);
  else map.set(key, [event]);
};

/**
 * Whether a wake's outcome is told: it is settled, and was not left `"untold"`.
 * @param outcome the wake's outcome, or none when it is not settled
 */
export const isTold = (outcome: TraceEvent["outcome"]): boolean => outcome !== undefined && outcome !== "untold";

/**
 * The wake events whose `outcome` or `runId` is to change, as corrected copies for `appendToStore`. A wake with a told outcome is left; one that is `"untold"` is asked again (the ledger may be whole
 * by now); one whose window is still open and has not written is left ABSENT, so each wake is rewritten once, when it settles. `wrote` is final at once: a later turn cannot undo it.
 * A window is the wake's own span, from its order to its last turn, not the gap to the next order, because a seat is idle most of that gap and an unattributed send from a person's shell would fall in it.
 * The ledger keeps only `argv[1] argv[2]` and the exit status, and a file edit or a `git push` is in no ledger, so a write can be shown but its absence cannot. A trim that outran the ingest leaves the store short, so a quiet window can be a gap: `countedHours` and the turn's own `gh` commands screen for it, and neither proves a whole ledger.
 * @param seams the wake events, the sends known from the logs, how whole the ledger is and the current time
 * @param seams.events the store's events, in which the wakes, their turns and their `gh` calls sit
 * @param seams.sends see {@link sendsOfLogs}
 * @param seams.readable whether the ledger is whole for the whole of `[from, to]` (see {@link countedHours})
 * @param seams.now the current time in ms, against which a wake's last turn is judged young or settled
 */
export function wakeOutcomes({ events, sends, readable, now }: WakeOutcomesInput): TraceEvent[] {
  const { turnsOfWake, callsOf, wakesOf } = groupWakeEvents(events);
  return correctedWakesOf(wakesOf, { turnsOfWake, callsOf, sends, readable, now });
}

function groupWakeEvents(events: TraceEvent[]) {
  const turnsOfWake: Map<string, TraceEvent[]> = new Map();
  const callsOf: Map<string, TraceEvent[]> = new Map();
  const wakesOf: Map<string, TraceEvent[]> = new Map();
  for (const event of events) {
    if (event.kind === "turn" && event.wakeId) pushTo(turnsOfWake, event.wakeId, event);
    else if (event.kind === "gh_call" && event.sessionId) pushTo(callsOf, event.sessionId, event);
    else if (event.kind === "wake") pushTo(wakesOf, event.session, event);
  }
  return { turnsOfWake, callsOf, wakesOf };
}

function correctedWakesOf(wakesOf: Map<string, TraceEvent[]>, evidence: Evidence): TraceEvent[] {
  return wakesOf.values().toArray().flatMap((wakes) => correctedWakesIn(wakes, evidence));
}

/**
 * The corrected copies of one session's wakes, each judged against the wake of that session that follows it.
 * @param wakes the wake events of one session
 * @param evidence what the wakes are ruled on from
 */
function correctedWakesIn(wakes: TraceEvent[], evidence: Evidence): TraceEvent[] {
  const inOrder = wakes.toSorted((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return inOrder.flatMap((wake, index) => {
    const copy = correctedWake(wake, inOrder[index + 1], evidence);
    return copy === null ? [] : [copy];
  });
}

/** The corrected copy of `wake`, whose session's next wake is `next`, or `null` when `evidence` changes nothing yet. */
function correctedWake(wake: TraceEvent, next: TraceEvent | undefined, evidence: Evidence): TraceEvent | null {
  const turns = untoldTurns(wake, evidence.turnsOfWake);
  if (turns === null) return null;
  const outcome = outcomeOfWake({ wake, next, turns }, evidence);
  if (outcome === undefined) return null;
  const runId = turns[0].transcript;
  return wake.outcome === outcome && wake.runId === runId ? null : { ...wake, outcome, runId };
}

/** The turns of `wake` in time order, or `null` when its outcome is told or `turnsOfWake` holds none for it. */
function untoldTurns(wake: TraceEvent, turnsOfWake: Map<string, TraceEvent[]>): TraceEvent[] | null {
  const turns = turnsOfWake.get(wake.id);
  if (isTold(wake.outcome) || !turns?.length) return null;
  return turns.toSorted((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

function outcomeOfWake({ wake, next, turns }: OutcomeOfWakeInput, { callsOf, sends, readable, now }: Evidence): TraceEvent["outcome"] {
  const [lastTurn] = turns.slice(-1);
  const lastTurnAt = lastTurn.at;
  const { from, to } = wakeWindow({ wakeAt: wake.at, lastTurnAt, nextAt: next?.at });
  const calls = callsWithin(turns, callsOf, { from, to });
  if (calls.some(isLedgerWrite) || turns.some(changedSomething)) return "wrote";
  if (next === undefined && now - lastTurnAt < OUTCOME_QUIET_MS) return undefined;
  if (!readable(from, to) || isUnaccounted(turns, calls)) return "untold";
  return unwrittenOutcome(wake.session, sends.filter((send) => send.at >= from && send.at <= to));
}

/**
 * The span of a wake: from its order to its last turn, and no further than the session's next order.
 * @param times the wake's order, its last turn and the next order
 * @param times.wakeAt the time of the order
 * @param times.lastTurnAt the time of its last turn
 * @param times.nextAt the time of the session's next order, if there is one
 * @returns the first and last time of the span
 */
export function wakeWindow({ wakeAt, lastTurnAt, nextAt = Infinity }: WakeWindowInput): OutcomeWindow {
  return { from: Math.floor(wakeAt / MS_PER_SECOND) * MS_PER_SECOND, to: Math.min(lastTurnAt + WINDOW_SLACK_MS, nextAt) };
}

function callsWithin(turns: TraceEvent[], callsOf: Map<string, TraceEvent[]>, { from, to }: OutcomeWindow): TraceEvent[] {
  const transcripts = [...new Set(turns.map((turn) => turn.transcript))];
  return transcripts.flatMap((id) => (id ? callsOf.get(id) ?? [] : [])).filter((call) => call.at >= from && call.at <= to);
}

const isLedgerWrite = (call: TraceEvent) => LEDGER_WRITES.has(call.command ?? "") && call.exit === 0;

function changedSomething(turn: TraceEvent): boolean {
  return (turn.touchedRows?.length ?? 0) + (turn.touchedPrs?.length ?? 0) > 0 || turn.repoWrite === true;
}

/** Whether `turns` or their ledger `calls` leave room for a write nobody saw. */
function isUnaccounted(turns: TraceEvent[], calls: TraceEvent[]): boolean {
  const issued = turns.reduce((sum, turn) => sum + (turn.ghCommands ?? 0), 0);
  return turns.some((turn) => turn.repoWrite === undefined || turn.ghCommands === undefined || !turn.transcript)
    || (issued > 0 && calls.length === 0) || calls.some((call) => !LEDGER_READS.has(call.command ?? "") && !isLedgerWrite(call));
}

/** The outcome of a wake of `session` that wrote nothing, from what was `sent` in its window. */
function unwrittenOutcome(session: string, sent: Send[]): WakeOutcome | "untold" {
  if (sent.some((send) => send.from === session)) return "escalated";
  return sent.some((send) => send.from === null) ? "untold" : "no-op";
}

/**
 * The split of the wakes in `[from, to)` by cause. An outcome that is `"untold"` or ABSENT counts as `null`: both are "not told", which is the line a reader must not mistake for `no-op`; `unsettled` is the absent ones, a part of `null`.
 * @param args the events to split and the window of time to split them over, as one object
 * @param args.events the store's events, wakes among them
 * @param args.window the window of time, from and to in milliseconds, whose wakes are counted: from is the first time counted, and to the time the count stops before
 * @returns the window, the total over all causes, and one row per cause
 */
export function outcomeSplit({ events, window }: OutcomeSplitInput): OutcomeSplit {
  const total = emptyOutcomeRow("all causes");
  const byCause: Map<string, OutcomeRow> = new Map();
  for (const event of events) {
    if (event.kind !== "wake" || event.at < window.from || event.at >= window.to) continue;
    countOutcome(event, [causeRowOf(byCause, event.cause ?? "(no cause)"), total]);
  }
  return { window, total, byCause: byCause.values().toArray().toSorted((a, b) => b.wakes - a.wakes || a.cause.localeCompare(b.cause)) };
}

const emptyOutcomeRow = (cause: string): OutcomeRow => ({ cause, wakes: 0, wrote: 0, noOp: 0, escalated: 0, null: 0, unsettled: 0 });

function causeRowOf(byCause: Map<string, OutcomeRow>, cause: string): OutcomeRow {
  const row = byCause.get(cause) ?? emptyOutcomeRow(cause);
  byCause.set(cause, row);
  return row;
}

function countOutcome(wake: TraceEvent, rows: OutcomeRow[]) {
  const field = countField(wake.outcome);
  for (const into of rows) {
    into.wakes += 1;
    into[field] += 1;
  }
  if (wake.outcome === undefined) for (const into of rows) into.unsettled += 1;
}

/**
 * The count an outcome goes into: `null` for a wake not told, which an absent outcome is too.
 * @param outcome the wake's outcome, or none when it is not settled
 */
function countField(outcome: TraceEvent["outcome"]): "wrote" | "noOp" | "escalated" | "null" {
  if (outcome === "wrote") return "wrote";
  if (outcome === "no-op") return "noOp";
  if (outcome === "escalated") return "escalated";
  return "null";
}
