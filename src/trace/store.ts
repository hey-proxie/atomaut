import { sessionOf } from "../accounts/token-audit/transcript-turns.ts";
import type { EndedDeferral } from "../queue/deferral-log.types.ts";
import type { LedgerEntry } from "../readings/wakes-per-row.ts";
import { isWake, matchLedger } from "../readings/wakes-per-row.ts";
import type { Tokens } from "../ticket-mode/outcomes/index.types.ts";
import { readRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
import type { Rec, TranscriptRecord } from "../ticket-mode/outcomes/jsonl-records.types.ts";
import { COST_PRECISION, costOf } from "../ticket-mode/outcomes/prices.ts";
import { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
import type { Carry } from "./ingest/ingest-state.types.ts";
import type { Boundary, BoundaryInput, CompactionsInput, CostBy, CostReport, CostRow, KeepInput, MeasureState, PlacedWakeInput, PricedTurn, RowsAndPrs, Subject, SubjectNumbers, SummaryRequest, TranscriptInput, TranscriptRead } from "./store.types.ts";
import type { TraceEvent } from "./store/event-types.ts";
import { NO_USAGE_RECORD } from "./store/event-types.ts";
import type { MessageRecord } from "./store/transcript-record.types.ts";
import { callsBeforeOf, doesHoldToolResult, listedBy, turnsOf } from "./store/turn-reading.ts";
import type { MessageGroup } from "./store/turn-reading.types.ts";
export type { Tokens } from "../ticket-mode/outcomes/index.types.ts";
export { readRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
export type { Rec } from "../ticket-mode/outcomes/jsonl-records.types.ts";
export { costOf, PRICES } from "../ticket-mode/outcomes/prices.ts";
export { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
export { tokensOf } from "../ticket-mode/outcomes/tokens.ts";
export type { SummaryRequest } from "./store.types.ts";
export type { TraceEvent } from "./store/event-types.ts";
export { NO_USAGE_RECORD } from "./store/event-types.ts";
export type { ToolCall, ToolRead } from "./store/index.types.ts";
export { duplicateIds, openStore, readStore, readStoreLight } from "./store/store-reading.ts";
export type { Duplicates } from "./store/store-reading.types.ts";
export { appendEvents, appendToStore, compactStore, rewriteStore } from "./store/store-writes.ts";
export type { RewriteStage } from "./store/store-writes.types.ts";
export { openTraceIndex } from "./store/trace-index.ts";
export { ghCommandsOf, repositoryWriteOf, touchesOf } from "./store/turn-reading.ts";
export { countedHours, hourOf, hoursNotShort, OUTCOME_QUIET_MS, outcomeSplit, sendsOfLogs, wakeOutcomes } from "./store/wake-outcomes.ts";
export type { OutcomeRow } from "./store/wake-outcomes.types.ts";

export const DEFINITIONS = [
  "EVENT: one record in the store, `kind` turn | wake | compaction | gh_call | deferral, or one of GitHub's (`GITHUB_KINDS`). A record is never edited; running the ingest twice adds nothing, because every record has a stable `id`.",
  "TURN: one API message of a Claude session (de-duplicated by message id), with its tokens, cost and wall-clock. It belongs to the wake that precedes it in its transcript.",
  "COMPACTION (`kind: compaction`, agent-org#478): one `isCompactSummary` record of a transcript. THE CALL THAT WROTE THE SUMMARY IS IN NO TURN and the transcript holds no usage for it (measured on 1,351 compactions: the summary is a `user` record with no `usage`, `compact_boundary` carries only `preTokens`, `postTokens` and `durationMs`, and no record between them has one). Its usage exists only in Claude Code's own OpenTelemetry, as an `api_request` with `query_source: \"compact\"`, which `otel-receiver.ts` stores (as `querySource`) for a process launched with the exporter's variables. When the ingest finds that request (the same session id, nearest the summary record, each used once) the event carries `tokens`, `model` and `costUsd` (priced like a turn, `null` for a model with no price, never 0); when it does not, the event carries `costUsd: null` and `unmeasured: \"no-usage-record\"`, which is NOT a free compaction. An event stored before the reader has neither and is read as unmeasured. The call is separate from the turn that follows (which re-reads the window and is priced as a turn), so adding it counts nothing twice.",
  "WAKE: a delivery that started a model turn (wakes-per-row's definition). `deliveryLagMs` is delivery minus the time `wake` typed the order, when the ledger line pairs (not the gate's deferral, which no record keeps).",
  "WAKE OUTCOME (`outcome`, `runId` of a wake, agent-org#487, INFERRED from what the session issued between the order and its last turn, `wakeOutcomes`): `wrote` when the session issued a write verb (`gh issue|pr edit|comment|close|reopen|create|ready|merge|review`, from the ledger, or read off a turn's command text), or edited a file or ran `git commit|push` (a turn's `repoWrite`); else `escalated` when it ran `prompt:session` to another session (the two send logs name the sender); else `no-op`. A wake that did both is `wrote`. `null` when it cannot be told, never `no-op`: the ledger's hour is short in the store or uncounted (`countedHours`), the turns issued `gh` commands (`ghCommands`) and the ledger holds none of the session's calls in the window, the window holds a call whose verb the ledger does not keep (`gh api ...`), a turn was stored before `repoWrite` and `ghCommands` or names no transcript, or a send of an unnamed sender falls in it. ABSENT: not yet derived (a window still open). `runId` is the session id that ran the wake (the transcript's file name, the key `plugins/github/wrapper/gh` writes on each ledger line); `null` when the first turn names none.",
  "WALL-CLOCK OF A TURN (inferred): from the record before its first block to its last block. That record is stamped after a tool call ends, so the call is NOT in it: it is the model's own time.",
  "TOOL TIME OF A TURN (`toolMs`, measured): when the message follows a tool call, from the last block of the message before it to the tool's result record; `null` when it follows no tool call, never 0. A turn that follows an order or a prompt has none, and so does the first turn of a read when nothing was carried to say when the call began. A read carries the call and the results it has seen (HEY-134), so a reply read in a later run than its result is timed too.",
  "TOOL CALL OF A TURN (`toolCall`, measured, HEY-134): what `toolMs` timed: the calls of the previous message of the same thread. `tools` is each call's tool name; `commands` is the head of each `Bash` call among them, in order: the head of its first command that runs a check (`check-kind.ts`), else of its first that is not `cd`, `pushd`, `export` or `set`: the program past `VAR=value`, the shell's keywords and the wrappers `timeout`, `time`, `env`, `nice`, `ionice` and `nohup`, and only the words that name what it runs, at most 3 in all: a package manager's verb and, after `run`, `exec` or `dlx`, the next word; the program a one-off runner fetches and runs; the subcommand words of `git`, `gh` and `agent-org`; of any other program nothing more. It stops before a quoted body, a `=` value, a redirection, a URL with a login or a word the tool's redactor takes for a secret; comments and heredoc bodies are not commands (`\"\"` when no command can be read). It is never the whole command. `null` when `toolMs` is `null`; an ABSENT field is a turn stored before the reader, which is UNKNOWN and never zero time.",
  "TOOL READ (`toolRead`, measured): on the turn that CARRIES a result, the growth of the window the result caused: this turn's `input + cacheRead + cacheWrite5m + cacheWrite1h`, less the previous message's, less the previous message's own `output` (which re-enters the window the same way). Present only when the previous message called `Read`, `Grep` or `Glob`; `tool` is that tool, or `mixed` when the message called more than one tool (any mix with a tool that is not one of the three is in it too), and `tokens` is `null` (never 0) when the window cannot be read that way: a prompt, an order or a compaction came between, the window shrank, or the previous message is not in the store. `null` on a turn stored by this reader means no such call preceded it; an ABSENT field is a turn stored before the reader, which says nothing.",
  "COST: tokens x the rate in PRICES, cache writes at the 1-hour rate when the split is absent (every transcript seen writes 1-hour). `null` for a model with no price. A STORED `costUsd` IS A FIRST READING, priced at the rates of the day it was ingested (the stored value switched cache-read pricing from $0.20 to $0.10 on 2026-10-08), so a sum of stored `costUsd` over the raw file is wrong for that reason as well as for the duplicate ids under SUPERSEDED: `repriceEvents` reprices every turn at read and `trace cost` is the command that sums.",
  "GITHUB EVENT: what GitHub's REST API holds of a row or pull request (`source: github`, session `github`): filed/opened, claimed/released (the claim-record comments), labeled/unlabeled for an order to a session or a hold, ready_for_review, reviewed (state, and the head it was posted on), head_moved, ci_run, added_to_merge_queue, removed_from_merge_queue, merged, closed.",
  "HEAD_MOVED (inferred): `at` is the commit's own date, not the push's; the timeline carries no push event. CI RUN: each head the timeline names is asked for its check-runs; the merge queue's own runs, on its temporary branch, and legacy commit statuses are not read.",
  "OUTCOME of a queue exit (inferred): `merged` when it falls within 5 s of the pull request's merge, else `unmerged` (an ejection or a person). GitHub writes the same event for both.",
  "KEY: row, pr and repo come from the order's cause key, else the session's name (worker-<n> is row n, reviewer-<n> is pull request n). An event with none is kept, with row null.",
  "SEVERAL ROWS (`rows`, `prs`): a cause key that lists rows (`row-call-count-signal/3125,3404`) puts the wake and its turns on EACH of them and leaves `row` null; a turn is then on every row it is listed under, so the cost of such a turn is in each of those rows' totals and the totals of two rows are not to be added.",
  "TOUCHED (`touchedRows`, `touchedPrs`, inferred): the rows and pull requests of the primary repository a turn WROTE to with `gh issue|pr edit|comment|close|reopen|ready|merge|review <n>`, read off the command text. A `gh issue view` is not a write; a command that names another clone or another `--repo`, and a `gh api` write, are not read. It puts a ruling's turn on the row ruled on when the order that woke the seat named another subject, or none (an order typed by `prompt:session` has no ledger line).",
  "CODEX TURN (`harness: codex`, `source: transcript`): one model request of a Codex reviewer session (`~/.codex/sessions`), keyed to the pull request in its name (`reviewer-<n>`), with tokens (`input` the uncached part, `cacheRead` the cached part, `output` including reasoning) and the model. `costUsd` is null when PRICES has no row for the model (only `gpt-5.6-luna` has one, quoted from OpenAI's model page) or the request's prompt is above that row's `maxPrompt`. Its wall-clock runs from the last record sent to the model.",
  "DEFERRAL (`kind: deferral`, `source: deferral-log`, #3510): one wait of an order for a busy seat, written by the gate's own tick when it ENDED (`wake-deferral-log`, beside `wake-deferred`): `startedAt` is the tick that first found the order deferred, `completedAt` (and `at`) the tick that found it no longer deferred, so each end is at most one tick late, and `how` is `delivered` (the ledger holds that cause key at or after the start) or `gone` (it left with no delivery: the order stopped being true). `session` is the addressee in the key. KEYED BY THE CAUSE KEY'S ROW OR PULL REQUEST (`subjectOf`), else the session's name. A wait still OPEN is not here (the log holds ended ones), and a wait that ended before the first tick to write the log is in no record: it can only be inferred from the review event, the ledger's delivery and the seat's own turns.",
  "GH CALL (`kind: gh_call`, `source: gh-ledger`, #3516): one line of a `gh-calls.tsv` ledger (`plugins/github/wrapper/gh`, #3466), with `account`, `resource` (`graphql`, `graphql?` for a call only inferred to spend that pool, `core`, `other`), `cost` (the points the RESPONSE carried, else null: most list calls carry none, so a null cost on a GraphQL call is a FLOOR of one point), `exit` (the call's exit status; `status` is a CI run's), `command` (its first two arguments), `workspace` and `script` (what the calling process was). KEYED BY THE LINE'S SESSION ID (#3589): `plugins/github/wrapper/gh` writes `CLAUDE_CODE_SESSION_ID` (a Codex session's `CODEX_THREAD_ID`) on each call, which is the file name of its transcript, and a turn carries its transcript's id; a call is on that session and, through the session's next turn, on a row (`keyedBy: session`). A line with no id (a unit or script outside any session, or a line written before the wrapper named its session) is `unkeyed: script`; one whose session has no later turn in the store yet is `unkeyed: no-turn`; either way the call's session is `gh-ledger` and it has no row. A ledger keeps 2 MiB, so a call older than its trim is not in the store unless it was ingested first.",
  "SUPERSEDED: the store keeps ONE line per event id. A corrected copy of an event (a turn re-read after a fix to its attribution) is appended and the stored one is overwritten with newlines, which every reader skips; an identical copy adds nothing. A file from before that can carry an id twice, and the LAST copy is the event: `trace compact-store` removes the rest, so a sum over the file's lines is a sum over its events.",
];

/**
 * The events with every turn's `costUsd` REPRICED from `PRICES` as it stands now, never read off the line it was stored on: the store is append-only and a transcript that has not
 * changed is not read again, so a price added after ingest (a11ign/a11ign#3582) would otherwise never reach the turns stored before it (#3638: 147,675 turns kept `null`).
 * A model with no price stays `null`. A turn with no `tokens` has nothing to price from and is left as stored, and any event that is not a turn or a measured compaction is returned as it came.
 * @param events the stored events, in the order the store holds them
 */
export function repriceEvents(events: TraceEvent[]): TraceEvent[] {
  return events.map((event) => {
    if (event.kind !== "turn" && event.kind !== "compaction") return event;
    if (!event.tokens) return event;
    const costUsd = costOf(event.model, event.tokens) ?? undefined;
    return costUsd === event.costUsd ? event : { ...event, costUsd };
  });
}

/** Causes whose key ends in a bare number, and what that number is. A cause not listed is NOT guessed at: its subject is unknown, not absent. */
const BARE_NUMBER_IS = new Map([
  ["ready-row-unclaimed", "row"], ["row-call-count-signal", "row"], ["row-off-board", "row"], ["pr-green-unarmed", "pr"], ["pr-codeowner-review-missing", "pr"],
]);

/**
 * One event per ended deferral of the gate's log (`deferral-log.ts`). The id is made of the cause key and the start, so a line read twice (a tick killed between the log and `wake-deferred` appends it
 * again) is the one event. `at` is the END, which is when the store learned of it; the start is `startedAt`.
 * @param spans the deferrals the gate's log ended, one per entry
 * @param rowRepository the name of the primary repository, for a session that names no row or pull request
 */
export function eventsOfDeferrals(spans: EndedDeferral[], rowRepository: string): TraceEvent[] {
  return spans.map(({ key, startMs, endMs, how }) => {
    const [session = key, cause = null] = key.split("/", 2);
    const subject = subjectOf(key);
    const several = subjectsOf(key);
    const isSessionOnly = subject.row === null && subject.pr === null && !several.rows && !several.prs;
    const named = isSessionOnly ? subjectOfSession(session, rowRepository) : { ...subject, ...several };
    return { id: `deferral:${key}:${startMs}`, kind: "deferral", source: "deferral-log", at: endMs, session, ...named, cause, causeKey: key, wakeId: null, startedAt: startMs, completedAt: endMs, how };
  });
}

/**
 * The rows or pull requests a cause key names when it names SEVERAL, as a comma list (`row-call-count-signal/3125,3404`): `subjectOf` keeps `row: null` for it,
 * because the first of the list is a guess, and an event the key names twice was about both. `{}` for a key that names one subject or none.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectsOf(key: string): SubjectNumbers {
  const parts = key.split("/");
  const cause = parts[1] ?? "";
  const subject = parts.slice(2).join("/").split("@deferred:", 1)[0];
  const meaning = BARE_NUMBER_IS.get(cause);
  if (!meaning || !/^\d+(,\d+)+$/.test(subject)) return {};
  const numbers = subject.split(",").map(Number);
  return meaning === "row" ? { rows: numbers } : { prs: numbers };
}

/**
 * The row and pull request a cause key names. `worker-3490/pr-review-blocked/pr-agent-org#165/...` is atomaut pull request 165; `pr-3406` is pull request 3406 of
 * the primary repository; `row-3390` is a row. `repo` is the keyed repository's name, or `null` for the primary.
 * A comma list such as `7,9` is not read as one number, because attributing it to the first would be a guess.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectOf(key: string): Subject {
  const parts = key.split("/");
  const cause = parts[1] ?? "";
  const subject = parts.slice(2).join("/").split("@deferred:", 1)[0];
  const row = /(?:^|\/)row-(\d+)/.exec(subject);
  if (row) return { row: Number(row[1]), pr: null, repo: null };
  const pr = /(?:^|\/)pr-(?:([\w.-]+)#)?(\d+)/.exec(subject);
  if (pr) return { row: null, pr: Number(pr[2]), repo: pr[1] ?? null };
  const awaiting = /^(\d+):[A-Z_]+/.exec(subject);
  if (awaiting) return { row: null, pr: Number(awaiting[1]), repo: null };
  return bareNumberSubjectOf(subject, cause);
}

function bareNumberSubjectOf(subject: string, cause: string): Subject {
  const bare = /^(\d+)$/.exec(subject);
  const meaning = BARE_NUMBER_IS.get(cause);
  if (bare && meaning === "row") return { row: Number(bare[1]), pr: null, repo: null };
  if (bare && meaning === "pr") return { row: null, pr: Number(bare[1]), repo: null };
  return { row: null, pr: null, repo: null };
}

/**
 * A message whose last block is younger than this may still be gaining blocks, and its turn is built from the LAST one, so it is held back to the next run.
 * Measured 2026-10-04 on 80 transcripts (1,985 messages): the longest gap between two blocks of one message was 47 s, and blocks of one message are sometimes
 * separated by other records, so "a record follows it" does not settle a message and only its age does.
 */
export const QUIET_MS = 5 * 60 * 1000;

/** How long a consumed ledger line is remembered: it must exceed wakes-per-row's `LEDGER_LEAD_MS` (10 min), the window in which a later wake could claim it again. */
const LEDGER_MEMORY_MS = 60 * 60 * 1000;


/**
 * A Claude transcript's id is its file name (`<id>.jsonl`), and is what `CLAUDE_CODE_SESSION_ID` holds in the session that wrote it: the key `plugins/github/wrapper/gh` writes on a `gh` call (#3589).
 * @param file the transcript's path, whose file name is the id
 * @returns the id
 */
const transcriptId = (file: string) => (file.split("/").pop() ?? file).replace(/\.jsonl$/, "");

/**
 * Every event one transcript holds, or the part of it from a resume point. A turn belongs to the latest wake before it; a turn before any wake belongs to the session
 * itself. `carry` is what the read before this one left (left out for a read from byte 0), and the returned `carry` and `consumed` are what the next one starts from:
 * `consumed` is how many bytes of `text` are turned into events (the rest is a half-written line or a message that may still be gaining blocks), so a caller that
 * resumes at `consumed` sees every event exactly as one read of the whole file would have given it. `now` defaults to "nothing is young": a caller that reads
 * a finished file in one piece holds nothing back. parseTranscript returns wakes without the times and usage this store needs, so the transcript is walked here again.
 * The session's name comes from the first order, since a tool result further down can quote another session's brief. The carried wake answers for a turn before the first wake of this read, which is how the row survives a resume.
 * @param args the transcript's text, its path and the state of the read before it, as one object
 * @param args.text the transcript's text, from the offset the read starts at
 * @param args.file the transcript's path, whose file name is its id
 * @param args.ledger the wake ledger's lines
 * @param args.rowRepo the name of the primary repository
 * @param args.carry the state the read before this one left, or left out for a read from byte 0
 * @param args.now the time a message counts as young from, so that a message whose last block is later is held back; `Infinity` holds nothing back
 */
export function eventsOfTranscript({ text, file, ledger, rowRepo, carry, now = Infinity }: TranscriptInput): TranscriptRead {
  const read = settledReadOf(text, now);
  const carried = carriedOf(carry);
  const wakes = placeWakes({ settled: read.settled, file, ledger, rowRepo, carried });
  const turns = turnEventsOf({ read, file, wakes, carried, rowRepo });
  return resultOf({ read, carry, carried, wakes, turns });
}

function settledReadOf(text: string, now: number) {
  const { records, unreadable, end, tail } = readRecords(text);
  const groups = messageGroups(records);
  const { boundary, held, settleAt } = settledBoundary({ records, groups, end, now });
  return { records, groups, unreadable, end, tail, boundary, held, settleAt, settled: records.filter(({ start }) => start < boundary) };
}

function placeWakes({ settled, file, ledger, rowRepo, carried }: { settled: Rec[]; file: string; ledger: LedgerEntry[]; rowRepo: string; carried: ReturnType<typeof carriedOf>; }) {
  const wakeRecords = settled.filter(({ record }) => isWake(record) && !Number.isNaN(Date.parse(record.timestamp ?? "")));
  const named = wakeRecords.map(({ record }) => sessionOf(String(record.message?.content))).find(Boolean) ?? null;
  const session = carried.session ?? named ?? `unnamed:${file.split("/").pop()}`;
  const wakes = wakeRecords.map(({ record }) => ({ at: Date.parse(record.timestamp ?? ""), bytes: Buffer.byteLength(String(record.message?.content)), session }));
  const free = ledger.filter((entry) => entry.session === session && carried.used.every((spent) => !(spent.at === entry.at && spent.key === entry.key)));
  const placings = matchLedger(wakes, free).wakes.map((wake) => placedWake(wake, { ledger, session, rowRepo }));
  return { named, session, placings, placed: placings.map(({ owner }) => owner) };
}

function turnEventsOf({ read, file, wakes, carried, rowRepo }: { read: ReturnType<typeof settledReadOf>; file: string; wakes: ReturnType<typeof placeWakes>; carried: ReturnType<typeof carriedOf>; rowRepo: string; }) {
  const { session } = wakes;
  const owner = (at: number) => wakes.placed.findLast((wake) => wake.at <= at) ?? carried.owner
    ?? { id: null, ...subjectOfSession(session, rowRepo), cause: null, causeKey: null };
  const turnGroups = read.groups.filter((group) => !read.held.includes(group));
  const calls = callsBeforeOf({ records: read.records, groups: turnGroups, end: read.settled.length, carried: carried.previous });
  const transcript = transcriptId(file);
  const events = [...turnsOf({ records: read.records, groups: turnGroups, session, transcript, owner, priorAt: carried.lastAt, sinceCall: carried.sinceCall, rowRepository: rowRepo, before: calls.byMessage }), ...compactionsOf({ records: read.settled, session, owner, transcript })];
  return { events, calls };
}

function resultOf({ read, carry, carried, wakes, turns }: { read: ReturnType<typeof settledReadOf>; carry?: Carry; carried: ReturnType<typeof carriedOf>; wakes: ReturnType<typeof placeWakes>; turns: ReturnType<typeof turnEventsOf>; }) {
  const latest = wakes.placed.at(-1) ?? carried.owner;
  const events: TraceEvent[] = wakes.placings.map(({ event }) => event);
  events.push(...turns.events);
  const spent = wakes.placings.flatMap(({ spentLines }) => spentLines);
  const lastAt = read.settled.findLast((candidate) => !Number.isNaN(candidate.at))?.at ?? carried.lastAt;
  const remembered = [...carried.used, ...spent].filter((entry) => latest === null || entry.at >= latest.at - LEDGER_MEMORY_MS);
  return {
    session: wakes.session, events, unreadable: read.unreadable.filter((start) => start < read.boundary || start === read.tail).length, consumed: read.boundary, held: read.held.length, settleAt: read.settleAt,
    carry: { session: carried.session ?? wakes.named, owner: latest, lastAt, used: remembered, previous: turns.calls.previous, sinceCall: sinceLastAssistant([...carried.sinceCall, ...read.settled]) }, namedLate: carry !== undefined && carry.session === null && wakes.named !== null,
  };
}

/**
 * What a carried read leaves for the next one, each piece at its default when the read carried nothing: the session, the wake in force, its last time, the lines it spent,
 * and the calls its first message follows.
 * @param carry the read before this one, or left out for a read from byte 0
 * @returns the carried pieces, defaulted
 */
function carriedOf(carry?: Carry) {
  return {
    session: carry?.session ?? null,
    owner: carry?.owner ?? null,
    lastAt: carry?.lastAt ?? null,
    used: carry?.used ?? [],
    previous: carry?.previous ?? null,
    sinceCall: carry?.sinceCall ?? [],
  };
}

/** What of `records` a later read needs to time the call its first message follows: the last assistant record and the user records after it, bare of what they said. */
function sinceLastAssistant(records: Rec[]): Rec[] {
  const from = Math.max(0, records.findLastIndex(({ record }) => record?.type === "assistant"));
  return records.slice(from).filter(({ at, record }) => !Number.isNaN(at) && (record?.type === "assistant" || record?.type === "user")).map(bareRecord);
}

/** `whole` with only what timing reads of it: its time, its type, and whether it answers a tool call. */
function bareRecord(whole: Rec): Rec {
  const { record } = whole;
  const answers = record.type === "user" && doesHoldToolResult(record) ? [{ type: "tool_result" }] : [];
  return { ...whole, record: { type: record.type, message: { content: answers } } };
}

function placedWake(wake: ReturnType<typeof matchLedger>["wakes"][number], { ledger, session, rowRepo }: PlacedWakeInput) {
  const key = ledger.find((entry) => entry.session === session && entry.at === wake.typedAt && entry.cause === wake.cause)?.key ?? null;
  const named = subjectNamedBy(key, session, rowRepo);
  const id = `wake:${session}:${wake.at}`;
  const cause = wake.cause === "unknown" ? null : wake.cause;
  const owner = { at: wake.at, id, ...named, cause, causeKey: key };
  const event: TraceEvent = { id, kind: "wake", source: "wake-ledger", at: wake.at, session, ...named, cause, causeKey: key, wakeId: id, bytes: wake.bytes,
    deliveryLagMs: cause === null ? undefined : Math.max(0, wake.at - wake.typedAt) };
  return { owner, event, spentLines: key ? [{ at: wake.typedAt, key }] : [] };
}

function subjectNamedBy(key: string | null, session: string, rowRepository: string) {
  const subject = key ? subjectOf(key) : { row: null, pr: null, repo: null };
  const several: ReturnType<typeof subjectsOf> = key ? subjectsOf(key) : {};
  const isSessionOnlyCopy = subject.row === null && subject.pr === null && !several.rows && !several.prs;
  return isSessionOnlyCopy ? { ...subjectOfSession(session, rowRepository) } : { ...subject, ...several };
}

/**
 * The byte before which everything is settled: the start of the earliest message still young enough to be gaining blocks, or `end`. A message is wholly before the
 * boundary or wholly after it: a settled message with blocks on both sides pulls the boundary back to its first block.
 * @param args the records of a read and the time it is made, as one object
 * @param args.records the transcript's records, each with its byte position and its time
 * @param args.groups the messages of the records, one group per message id
 * @param args.end the byte where the last complete record ends
 * @param args.now the time the read is made, in milliseconds since the epoch
 * @returns the boundary, the messages held back, and when the youngest settles
 */
function settledBoundary({ records, groups, end, now }: BoundaryInput): Boundary {
  const young = groups.filter((group) => now - records[group.last].at < QUIET_MS);
  const boundary = keepMessagesWhole({ records, groups, boundary: Math.min(end, ...young.map((group) => records[group.first].start)) });
  const held = groups.filter((group) => records[group.last].start >= boundary);
  const settleAt = young.length > 0 ? Math.max(...young.map((group) => records[group.last].at)) + QUIET_MS : null;
  return { boundary, held, settleAt };
}

function keepMessagesWhole({ records, groups, boundary }: KeepInput): number {
  let pulled = boundary;
  let before: number;
  do {
    before = pulled;
    pulled = pulledBackBy(records, groups, pulled);
  } while (!Object.is(before, pulled));
  return pulled;
}

/**
 * `pulled` moved back, in the order of `groups`, to the first block of each message that has blocks on both sides of it.
 * @param records the transcript's records, each with its byte position
 * @param groups the messages of the records
 * @param pulled the byte the boundary is at now
 */
function pulledBackBy(records: Rec[], groups: MessageGroup[], pulled: number): number {
  let next = pulled;
  for (const group of groups) {
    if (records[group.first].start < next && records[group.last].start >= next) next = records[group.first].start;
  }
  return next;
}

/**
 * One group per `message.id`: the position of its first and last block (in `records`) and its last record, whose usage is final.
 * A message is written once per content block, so its turn is built from the last record, whose usage is the final figure.
 */
function messageGroups(records: Rec[]): MessageGroup[] {
  const byMessage: Map<string, MessageGroup> = new Map();
  for (const [position, { record }] of records.entries()) {
    if (isMessageRecord(record)) byMessage.set(record.message.id, { id: record.message.id, first: byMessage.get(record.message.id)?.first ?? position, last: position, record });
  }
  return byMessage.values().toArray();
}

const isMessageRecord = (record: TranscriptRecord): record is MessageRecord => record?.type === "assistant" && Boolean(record.message?.id) && Boolean(record.message?.usage);


/**
 * One event per compaction summary record. THE TRANSCRIPT HOLDS NO USAGE FOR THE CALL THAT WROTE IT (a11ign/agent-org#478, measured: 0 of 1,351 compactions have a record with
 * `usage` between `compact_boundary`'s start and the summary, and the summary is a `user` record), so the event is born `unmeasured`; `measureCompactions` fills it from Claude
 * Code's own `api_request` when the exporter saw the call. `transcript` is the id that request names as its `session.id`.
 * @param args the read's records that may be compaction summaries, and the session, wake and transcript they belong to, as one object
 * @param args.records the read's records that may be compaction summaries, with their positions and times
 * @param args.session the session the compactions belong to
 * @param args.owner the wake in force at a given time
 * @param args.transcript the id of the transcript the compactions were read from
 */
function compactionsOf({ records, session, owner, transcript }: CompactionsInput): TraceEvent[] {
  return records.filter(({ record }) => record?.isCompactSummary === true && !Number.isNaN(Date.parse(record.timestamp ?? ""))).map(({ at }) => {
    const own = owner(at);
    return { id: `compaction:${session}:${at}`, kind: "compaction", source: "transcript", at, session, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own),
      cause: own.cause, causeKey: own.causeKey, wakeId: own.id, transcript, costUsd: undefined, unmeasured: NO_USAGE_RECORD };
  });
}

/** A request and the summary record it wrote are stamped milliseconds apart (measured: 5 ms); a minute is far more than that and far less than the gap between two compactions. */
export const SUMMARY_MATCH_MS = 60_000;
const COMPACT_QUERY_SOURCE = "compact";

/**
 * The batch an ingest appends, with the usage of each compaction's summary call where the store holds the exporter's request for it: the compactions of the batch, and the ones
 * already stored `unmeasured` whose request has arrived since (the receiver is another writer, so it is often later than the transcript). A late one is a corrected copy of the
 * stored event and replaces it (SUPERSEDED); one still `unmeasured` is not appended again.
 * @param batch the batch an ingest appends, whose compactions may gain their usage from requests the store holds
 * @param stored the store's events, among them the `api_request` lines of `otel-receiver.ts`
 */
export function withCompactionUsage(batch: TraceEvent[], stored: TraceEvent[]): TraceEvent[] {
  const requests = stored.filter((event) => (event.kind as string) === "api_request") as unknown as SummaryRequest[];
  if (requests.length === 0) return batch;
  const inBatch = new Set(batch.map((event) => event.id));
  const late = stored.filter((event) => event.kind === "compaction" && event.unmeasured === NO_USAGE_RECORD && !inBatch.has(event.id));
  const measured = new Map(measureCompactions([...batch.filter((event) => event.kind === "compaction"), ...late], requests).map((event) => [event.id, event]));
  return [...batch.map((event) => measured.get(event.id) ?? event), ...late.map((event) => measured.get(event.id) as TraceEvent).filter((event) => event.unmeasured === undefined)];
}

/**
 * The compactions with the usage of the call that wrote their summary, where Claude Code's exporter saw it: `api_request` with `query_source: "compact"`, of the same session id,
 * nearest the summary record, each request used once. Its tokens go in the store's shape (an unsplit cache write at the 1-hour rate, as the COST definition says), priced by `costOf`:
 * `null` for a model with no price, never 0. A compaction with no such request, or whose request lacks a count, is returned as it came: `unmeasured`, not free.
 * It is a SEPARATE API call from every turn, so no turn changes and none is added.
 * @param compactions the compaction events to measure
 * @param requests the exporter's requests the store holds, among them the summary calls
 */
export function measureCompactions(compactions: TraceEvent[], requests: SummaryRequest[]): TraceEvent[] {
  const wanted = requests.filter((request) => request.kind === "api_request" && request.querySource === COMPACT_QUERY_SOURCE && request.sessionId !== null);
  const used = new Set<string>();
  return compactions.toSorted((a, b) => a.at - b.at).map((compaction) => measuredCompaction(compaction, { wanted, used }));
}

function measuredCompaction(compaction: TraceEvent, { wanted, used }: MeasureState): TraceEvent {
  if (compaction.kind !== "compaction" || compaction.transcript === undefined) return compaction;
  const found = nearestSummaryCall(compaction, { wanted, used });
  if (!found) return compaction;
  used.add(found.id);
  const tokens: Tokens = { input: found.usage.input as number, output: found.usage.output as number, cacheRead: found.usage.cacheRead as number, cacheWrite5m: 0, cacheWrite1h: found.usage.cacheCreation as number };
  const measured: TraceEvent = { ...compaction, tokens, costUsd: found.model === null ? undefined : (costOf(found.model, tokens) ?? undefined) };
  if (found.model !== null) measured.model = found.model;
  delete measured.unmeasured;
  return measured;
}

function nearestSummaryCall(compaction: TraceEvent, { wanted, used }: MeasureState): SummaryRequest | undefined {
  const near = wanted.filter((request) => request.sessionId === compaction.transcript && !used.has(request.id) && Math.abs(request.at - compaction.at) <= SUMMARY_MATCH_MS)
    .toSorted((a, b) => Math.abs(a.at - compaction.at) - Math.abs(b.at - compaction.at) || a.at - b.at);
  return near.find(({ usage }) => [usage.input, usage.output, usage.cacheRead, usage.cacheCreation].every((count) => count !== null));
}


/** What Claude Code's own cost display reads a cache-read token at, per million (the stored value was priced at it until 2026-10-08, and `PRICES` holds the page's rate). */
export const CLIENT_CACHE_READ_RATE = 0.2;

export const COST_BY: CostBy[] = ["day", "row", "cause", "session"];

const NO_KEY = { row: "(no row)", cause: "(no cause)" };

/**
 * The turns of a store summed by `day` (UTC), `row`, `cause` or `session`: each turn ONCE (the caller hands in one event per id) and priced from `PRICES` at the call, never from the stored
 * `costUsd` (a stored value that disagrees is not the one summed). `usdAtClientRate` is the same turns with every cache-read token priced at `CLIENT_CACHE_READ_RATE`, so the two differ by
 * the cache-read tokens times the gap between that rate and the model's own. A turn with no price (or no tokens) is counted in `unpriced` and adds no dollars, which is not the same as free.
 * @param events the events of the store, turns among them
 * @param by the key the turns are summed under: a day, a row, a cause or a session
 * @param since the time from which turns count, or `null` to count them all
 * @returns the rows by key, and the total, in which a turn counts once however many rows it is on
 */
export function costBy(events: TraceEvent[], by: CostBy, since: number | null = null): CostReport {
  const isEarly = (event: TraceEvent) => since !== null && event.at < since;
  const priced = events.filter((event) => event.kind === "turn" && !isEarly(event)).map(pricedTurn);
  let total = emptyCostRow("total");
  for (const one of priced) total = addedCost(total, one);
  const rows = new Map<string, CostRow>();
  for (const one of priced) for (const key of costKeys(one.turn, by)) rows.set(key, addedCost(rows.get(key) ?? emptyCostRow(key), one));
  return { rows: rows.values().toArray().map(settledCostRow).toSorted((a, b) => a.key.localeCompare(b.key, "en", { numeric: true })), total: settledCostRow(total) };
}

function emptyCostRow(key: string): CostRow {
  return { key, turns: 0, unpriced: 0, usd: 0, usdAtClientRate: 0 };
}

function addedCost(row: CostRow, { usd, atClient }: PricedTurn): CostRow {
  if (usd === null || atClient === null) return { ...row, turns: row.turns + 1, unpriced: row.unpriced + 1 };
  return { ...row, turns: row.turns + 1, usd: row.usd + usd, usdAtClientRate: row.usdAtClientRate + atClient };
}

function settledCostRow(row: CostRow): CostRow {
  return { ...row, usd: Math.round(row.usd * COST_PRECISION) / COST_PRECISION, usdAtClientRate: Math.round(row.usdAtClientRate * COST_PRECISION) / COST_PRECISION };
}

function pricedTurn(turn: TraceEvent) {
  const usd = turn.tokens ? costOf(turn.model, turn.tokens) : null;
  const atClient = turn.tokens ? costOf(turn.model, turn.tokens, CLIENT_CACHE_READ_RATE) : null;
  return { turn, usd, atClient };
}

/**
 * The keys a turn is reported under. A turn on SEVERAL rows (`rows`, `row` null) is under each of them, as `DEFINITIONS` says, so the rows of a `--by row` are not to be added.
 * @param event the turn
 * @param by the key the turns are summed under
 */
function costKeys(event: TraceEvent, by: CostBy): string[] {
  if (by === "day") return [new Date(event.at).toISOString().slice(0, "YYYY-MM-DD".length)];
  if (by === "session") return [event.session];
  if (by === "cause") return [event.cause ?? NO_KEY.cause];
  if (event.row !== null) return [`#${event.row}`];
  return event.rows && event.rows.length > 0 ? event.rows.map((row) => `#${row}`) : [NO_KEY.row];
}


/**
 * The events about a subject: those of its rows, and of its pull requests (the ones that close the rows, and the one asked about when it IS a pull request).
 * @param events the events to choose from
 * @param subject the rows and pull requests asked about
 * @param subject.rows the rows asked about
 * @param subject.prs the pull requests asked about
 * @returns the events about the subject, in time order
 */
export function eventsForRow(events: TraceEvent[], { rows, prs }: RowsAndPrs): TraceEvent[] {
  const wantedRows = new Set(rows);
  const wantedPulls = new Set(prs);
  const isAbout = (event: TraceEvent) => (event.row !== null && wantedRows.has(event.row)) || (event.pr !== null && event.repo === null && wantedPulls.has(event.pr))
    || [...(event.rows ?? []), ...(event.touchedRows ?? [])].some((row) => wantedRows.has(row)) || [...(event.prs ?? []), ...(event.touchedPrs ?? [])].some((pr) => wantedPulls.has(pr));
  return events.filter(isAbout)
    .toSorted((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id));
}
