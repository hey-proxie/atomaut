/**
 * The trace store's front door: what each of its words means, the reads and writes of the file, and the events one transcript holds.
 */
import { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
import type { ResultInput, TranscriptInput, TranscriptRead, TurnEventsInput } from "./store.types.ts";
import type { TraceEvent } from "./store/event-types.ts";
import { carriedOf, LEDGER_MEMORY_MS, sinceLastAssistant } from "./store/transcript/carried-state.ts";
import { compactionsOf } from "./store/transcript/compaction-events.ts";
import { settledReadOf } from "./store/transcript/settled-boundary.ts";
import { placeWakes } from "./store/transcript/wake-placing.ts";
import { turnsOf } from "./store/turn-reading.ts";
import { callsBeforeOf } from "./store/turn-reading/calls-before.ts";
export type { Tokens } from "../ticket-mode/outcomes/index.types.ts";
export { readRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
export type { Rec } from "../ticket-mode/outcomes/jsonl-records.types.ts";
export { costOf, PRICES } from "../ticket-mode/outcomes/prices.ts";
export { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
export { tokensOf } from "../ticket-mode/outcomes/tokens.ts";
export type { TraceEvent } from "./store/event-types.ts";
export { NO_USAGE_RECORD } from "./store/event-types.ts";
export type { ToolCall, ToolRead } from "./store/index.types.ts";
export { duplicateIds, openStore, readStore, readStoreLight } from "./store/store-reading.ts";
export type { Duplicates } from "./store/store-reading.types.ts";
export { appendEvents, appendToStore, compactStore, rewriteStore } from "./store/store-writes.ts";
export type { RewriteStage } from "./store/store-writes.types.ts";
export { openTraceIndex } from "./store/trace-index.ts";
export { ghCommandsOf, repositoryWriteOf, touchesOf } from "./store/turn-reading/writes.ts";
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

function turnEventsOf({ read, file, wakes, carried, rowRepo }: TurnEventsInput) {
  const { session } = wakes;
  const owner = (at: number) => wakes.placed.findLast((wake) => wake.at <= at) ?? carried.owner
    ?? { id: null, ...subjectOfSession(session, rowRepo), cause: null, causeKey: null };
  const turnGroups = read.groups.filter((group) => !read.held.includes(group));
  const calls = callsBeforeOf({ records: read.records, groups: turnGroups, end: read.settled.length, carried: carried.previous });
  const transcript = transcriptId(file);
  const events = [...turnsOf({ records: read.records, groups: turnGroups, session, transcript, owner, priorAt: carried.lastAt, sinceCall: carried.sinceCall, rowRepository: rowRepo, before: calls.byMessage }), ...compactionsOf({ records: read.settled, session, owner, transcript })];
  return { events, calls };
}

function resultOf({ read, carry, carried, wakes, turns }: ResultInput) {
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
