/**
 * Split out of `src/trace/store.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: BARE_NUMBER_IS, CallBefore, DEFINITIONS, FILE_TOOLS, GH_COMMAND, GH_WRITES, GH_WRITE_VERBS, GIT_WRITES, LEDGER_MEMORY_MS, MessageGroup, NO_USAGE_RECORD, OTHER_CLONE, Owner, QUIET_MS, READ_TOOLS, SCRATCH_PATH, ToolCall, ToolRead, TraceEvent, WakeOutcome, assistantBefore, bareRecord, blocksOf, callsBeforeOf, callsMade, carriedOf, compactionsOf, effortOf, eventsOfTranscript, ghCommandsOf, ghWritesOf, holdsToolResult, listedBy, messageGroups, namesNoOtherRepo, onlyToolResults, placedWake, recordBefore, repoWriteOf, repriceEvents, settledBoundary, sinceLastAssistant, subjectNamedBy, subjectOf, subjectsOf, toolMsBefore, toolReadOf, touchesOf, transcriptId, turnsOf, userRecordsBefore, windowOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { sessionOf } from "../token-audit.ts";
import { isWake, matchLedger } from "../wakes-per-row.ts";
import type { LedgerEntry } from "../wakes-per-row.ts";
import type { GithubKind } from "./github-events.ts";
import { type Tokens, tokensOf } from "./tokens.ts";
import { commandHead } from "./command-head.ts";
import { costOf } from "./prices.ts";
import { type Rec, readRecords } from "../ticket-mode/outcomes/jsonl-records.ts";
import { subjectOfSession } from "../ticket-mode/outcomes/session-subject.ts";
import type { Carry, Previous } from "./ingest-state.ts";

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
  "SUPERSEDED: the store keeps ONE line per event id. A corrected copy of an event (a turn re-read after a fix to its attribution) replaces the stored one on disk; an identical copy adds nothing. A file from before that can carry an id twice, and the LAST copy is the event: `trace compact-store` removes the rest, so a sum over the file's lines is a sum over its events.",
];

export type TraceEvent = {
  id: string; kind: "turn" | "wake" | "compaction" | "gh_call" | "deferral" | GithubKind; source: "transcript" | "wake-ledger" | "github" | "gh-ledger" | "deferral-log"; at: number; session: string; row: number | null;
  pr: number | null; repo: string | null; cause: string | null; causeKey: string | null; wakeId: string | null; model?: string; tokens?: Tokens;
  costUsd?: number | null; toolRead?: ToolRead | null; toolCall?: ToolCall | null; transcript?: string; wallClockMs?: number | null; toolMs?: number | null; deliveryLagMs?: number | null; bytes?: number; sidechain?: boolean; harness?: "codex";
  rows?: number[]; prs?: number[]; touchedRows?: number[]; touchedPrs?: number[]; actor?: string | null; seq?: number; claimant?: string; name?: string; state?: string | null; status?: string; headSha?: string; mergeSha?: string; startedAt?: number;
  completedAt?: number | null; how?: "delivered" | "gone"; outcome?: "merged" | "unmerged" | WakeOutcome | null; runId?: string | null; repoWrite?: boolean; ghCommands?: number; account?: string; resource?: string; cost?: number | null; exit?: number; command?: string; workspace?: string;
  script?: string; sessionId?: string; keyedBy?: "session" | "time" | null; unkeyed?: "script" | "no-turn";
  /** a turn's reasoning effort as Claude Code wrote it on the transcript record; ABSENT when the record carried none, which is not `low` (agent-org#469) */
  effort?: string;
  /** a compaction whose summary call has no readable usage (`costUsd` is then null, never 0); ABSENT on a measured one, and on one stored before the reader, which says nothing */
  unmeasured?: typeof NO_USAGE_RECORD;
};

export const NO_USAGE_RECORD = "no-usage-record";

/** What a wake did (agent-org#487). On a `wake` event `outcome` is one of these or `null`; on a queue exit it is `merged` | `unmerged`: the kinds do not overlap. */
export type WakeOutcome = "wrote" | "no-op" | "escalated";

export type ToolRead = { tool: "Read" | "Grep" | "Glob" | "mixed"; tokens: number | null };

/** `tools` names each call of a message, and `commands` the head (`commandHead`) of each `Bash` call among them. */
export type ToolCall = { tools: string[]; commands: string[] };

/**
 * The events with every turn's `costUsd` REPRICED from `PRICES` as it stands now, never read off the line it was stored on: the store is append-only and a transcript that has not
 * changed is not read again, so a price added after ingest (a11ign/a11ign#3582) would otherwise never reach the turns stored before it (#3638: 147,675 turns kept `null`).
 * A model with no price stays `null`. A turn with no `tokens` has nothing to price from and is left as stored, and any event that is not a turn or a measured compaction is returned as it came.
 */
export function repriceEvents(events: TraceEvent[]): TraceEvent[] {
  return events.map((event) => {
    if (event.kind !== "turn" && event.kind !== "compaction") return event;
    if (!event.tokens) return event;
    const costUsd = costOf(event.model, event.tokens);
    return costUsd === event.costUsd ? event : { ...event, costUsd };
  });
}

/** Causes whose key ends in a bare number, and what that number is. A cause not listed is NOT guessed at: its subject is unknown, not absent. */
const BARE_NUMBER_IS = new Map([
  ["ready-row-unclaimed", "row"], ["row-call-count-signal", "row"], ["row-off-board", "row"], ["pr-green-unarmed", "pr"], ["pr-codeowner-review-missing", "pr"],
]);

/**
 * A message whose last block is younger than this may still be gaining blocks, and its turn is built from the LAST one, so it is held back to the next run.
 * Measured 2026-10-04 on 80 transcripts (1,985 messages): the longest gap between two blocks of one message was 47 s, and blocks of one message are sometimes
 * separated by other records, so "a record follows it" does not settle a message and only its age does.
 */
export const QUIET_MS = 5 * 60 * 1000;

/** How long a consumed ledger line is remembered: it must exceed wakes-per-row's `LEDGER_LEAD_MS` (10 min), the window in which a later wake could claim it again. */
const LEDGER_MEMORY_MS = 60 * 60 * 1000;

type MessageGroup = { id: string; first: number; last: number; record: any };

/**
 * Every event one transcript holds, or the part of it from a resume point. A turn belongs to the latest wake before it; a turn before any wake belongs to the session
 * itself. `carry` is what the read before this one left (`null` for a read from byte 0), and the returned `carry` and `consumed` are what the next one starts from:
 * `consumed` is how many bytes of `text` are turned into events (the rest is a half-written line or a message that may still be gaining blocks), so a caller that
 * resumes at `consumed` sees every event exactly as one read of the whole file would have given it. `now` defaults to "nothing is young": a caller that reads
 * a finished file in one piece holds nothing back.
 */
export function eventsOfTranscript({ text, file, ledger, rowRepo, carry = null, now = Number.POSITIVE_INFINITY }: { text: string; file: string; ledger: LedgerEntry[]; rowRepo: string; carry?: Carry | null; now?: number; }): { session: string; events: TraceEvent[]; unreadable: number; carry: Carry; consumed: number; held: number; settleAt: number | null; namedLate: boolean; } {
  const { records, unreadable, end, tail } = readRecords(text);
  const groups = messageGroups(records);
  const { boundary, held, settleAt } = settledBoundary({ records, groups, end, now });
  const settled = records.filter(({ start }) => start < boundary);
  const wakeRecords = settled.filter(({ record }) => isWake(record) && !Number.isNaN(Date.parse(record.timestamp)));
  // The session's name is the first ORDER's, never a mention of one further down (a tool result can quote another session's brief).
  const named = wakeRecords.map(({ record }) => sessionOf(record.message.content)).find(Boolean) ?? null;
  const carried = carriedOf(carry);
  const session = carried.session ?? named ?? `unnamed:${file.split("/").pop()}`;
  const wakes = wakeRecords.map(({ record }) => ({ at: Date.parse(record.timestamp), bytes: Buffer.byteLength(record.message.content), session }));
  const used = carried.used;
  const free = ledger.filter((entry) => entry.session === session && !used.some((spent) => spent.at === entry.at && spent.key === entry.key));
  const paired = matchLedger(wakes, free);
  const placings = paired.wakes.map((wake) => placedWake(wake, { ledger, session, rowRepo }));
  const events: TraceEvent[] = placings.map(({ event }) => event);
  const placed = placings.map(({ owner }) => owner);
  const spent = placings.flatMap(({ spentLines }) => spentLines);
  // The wake in force at the offset: the carried one answers for a turn before the first wake of this read, which is how the row survives a resume.
  const latest = placed.at(-1) ?? carried.owner;
  const owner = (at: number) => placed.findLast((wake) => wake.at <= at) ?? carried.owner
    ?? { id: null, ...subjectOfSession(session, rowRepo), cause: null, causeKey: null };
  const priorAt = carried.lastAt;
  const sinceCall = carried.sinceCall;
  const calls = callsBeforeOf({ records, groups: groups.filter((group) => !held.includes(group)), end: settled.length, carried: carried.previous });
  events.push(...turnsOf({ records, groups: groups.filter((group) => !held.includes(group)), session, transcript: transcriptId(file), owner, priorAt, sinceCall, rowRepo, before: calls.byMessage }), ...compactionsOf(settled, session, owner, transcriptId(file)));
  const lastAt = settled.findLast((candidate) => !Number.isNaN(candidate.at))?.at ?? priorAt;
  const remembered = [...used, ...spent].filter((entry) => latest === null || entry.at >= latest.at - LEDGER_MEMORY_MS);
  return {
    session, events, unreadable: unreadable.filter((start) => start < boundary || start === tail).length, consumed: boundary, held: held.length, settleAt,
    carry: { session: carried.session ?? named, owner: latest, lastAt, used: remembered, previous: calls.previous, sinceCall: sinceLastAssistant([...sinceCall, ...settled]) }, namedLate: carry !== null && carry.session === null && named !== null,
  };
}

/** A Claude transcript's id is its file name (`<id>.jsonl`), and is what `CLAUDE_CODE_SESSION_ID` holds in the session that wrote it: the key `plugins/github/wrapper/gh` writes on a `gh` call (#3589). */
const transcriptId = (file: string) => (file.split("/").pop() ?? file).replace(/\.jsonl$/, "");

/**
 * What a carried read leaves for the next one, each piece at its default when the read carried nothing: the session, the wake in force, its last time, the lines it spent,
 * and the calls its first message follows.
 * @param carry the read before this one, or `null` for a read from byte 0
 * @returns the carried pieces, defaulted
 */
function carriedOf(carry: Carry | null | undefined) {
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
  const answers = record.type === "user" && holdsToolResult(record) ? [{ type: "tool_result" }] : [];
  return { ...whole, record: { type: record.type, message: { content: answers } } };
}

function placedWake(wake: ReturnType<typeof matchLedger>["wakes"][number], { ledger, session, rowRepo }: { ledger: LedgerEntry[]; session: string; rowRepo: string; }) {
  const key = ledger.find((entry) => entry.session === session && entry.at === wake.typedAt && entry.cause === wake.cause)?.key ?? null;
  const named = subjectNamedBy(key, session, rowRepo);
  const id = `wake:${session}:${wake.at}`;
  const cause = wake.cause === "unknown" ? null : wake.cause;
  const owner = { at: wake.at, id, ...named, cause, causeKey: key };
  const event: TraceEvent = { id, kind: "wake", source: "wake-ledger", at: wake.at, session, ...named, cause, causeKey: key, wakeId: id, bytes: wake.bytes,
    deliveryLagMs: cause === null ? null : Math.max(0, wake.at - wake.typedAt) };
  return { owner, event, spentLines: key ? [{ at: wake.typedAt, key }] : [] };
}

function subjectNamedBy(key: string | null, session: string, rowRepo: string) {
  const subject = key ? subjectOf(key) : { row: null, pr: null, repo: null };
  const several: ReturnType<typeof subjectsOf> = key ? subjectsOf(key) : {};
  const isSessionOnlyCopy = subject.row === null && subject.pr === null && !several.rows && !several.prs;
  return isSessionOnlyCopy ? { ...subjectOfSession(session, rowRepo) } : { ...subject, ...several };
}

/**
 * The rows or pull requests a cause key names when it names SEVERAL, as a comma list (`row-call-count-signal/3125,3404`): `subjectOf` keeps `row: null` for it,
 * because the first of the list is a guess, and an event the key names twice was about both. `{}` for a key that names one subject or none.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectsOf(key: string): { rows?: number[]; prs?: number[]; } {
  const [, cause = "", ...rest] = key.split("/");
  const subject = rest.join("/").split("@deferred:")[0];
  const meaning = BARE_NUMBER_IS.get(cause);
  if (!meaning || !/^\d+(,\d+)+$/.test(subject)) return {};
  const numbers = subject.split(",").map(Number);
  return meaning === "row" ? { rows: numbers } : { prs: numbers };
}

/**
 * The row and pull request a cause key names. `worker-3490/pr-review-blocked/pr-agent-org#165/...` is atomaut pull request 165; `pr-3406` is pull request 3406 of
 * the primary repository; `row-3390` is a row. `repo` is the keyed repository's name, or `null` for the primary.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectOf(key: string): { row: number | null; pr: number | null; repo: string | null; } {
  const [, cause = "", ...rest] = key.split("/");
  const subject = rest.join("/").split("@deferred:")[0];
  const row = /(?:^|\/)row-(\d+)/.exec(subject);
  if (row) return { row: Number(row[1]), pr: null, repo: null };
  const pr = /(?:^|\/)pr-(?:([\w.-]+)#)?(\d+)/.exec(subject);
  if (pr) return { row: null, pr: Number(pr[2]), repo: pr[1] ?? null };
  const awaiting = /^(\d+):[A-Z_]+/.exec(subject);
  if (awaiting) return { row: null, pr: Number(awaiting[1]), repo: null };
  const bare = /^(\d+)$/.exec(subject); // `7,9` names two rows: attributing it to the first would be a guess
  const meaning = BARE_NUMBER_IS.get(cause);
  if (bare && meaning === "row") return { row: Number(bare[1]), pr: null, repo: null };
  if (bare && meaning === "pr") return { row: null, pr: Number(bare[1]), repo: null };
  return { row: null, pr: null, repo: null };
}

/**
 * The byte before which everything is settled: the start of the earliest message still young enough to be gaining blocks, or `end`. A message is wholly before the
 * boundary or wholly after it: a settled message with blocks on both sides pulls the boundary back to its first block.
 */
function settledBoundary({ records, groups, end, now }: { records: Rec[]; groups: MessageGroup[]; end: number; now: number; }): { boundary: number; held: MessageGroup[]; settleAt: number | null; } {
  const young = groups.filter((group) => now - records[group.last].at < QUIET_MS);
  let boundary = Math.min(end, ...young.map((group) => records[group.first].start));
  for (let moved = true; moved;) {
    moved = false;
    groups.forEach((group) => {
      if (records[group.first].start < boundary && records[group.last].start >= boundary) {
        boundary = records[group.first].start;
        moved = true;
      }
    });
  }
  const held = groups.filter((group) => records[group.last].start >= boundary);
  const settleAt = young.length > 0 ? Math.max(...young.map((group) => records[group.last].at)) + QUIET_MS : null;
  return { boundary, held, settleAt };
}

/**
 * One group per `message.id`: the position of its first and last block (in `records`) and its last record, whose usage is final.
 */
function messageGroups(records: Rec[]): MessageGroup[] {
  const byMessage: Map<string, MessageGroup> = new Map();
  for (const [position, { record }] of records.entries()) {
    const id = record?.type === "assistant" ? record.message?.id : null;
    if (id && record.message.usage) byMessage.set(id, { id, first: byMessage.get(id)?.first ?? position, last: position, record });
  }
  return [...byMessage.values()];
}

/**
 * The verbs of `gh issue` / `gh pr` that WRITE to the thing they name. A `view` is not here: a turn that only read a row was not what ruled on it, and a ruling's turn is
 * the one that edits or comments.
 */
/** `gh`'s own verbs (a regex source, so none of them is a string literal for the vocabulary ratchet to take for the project's words). */
export const GH_WRITE_VERBS = /edit|comment|close|reopen|ready|merge|review/.source.split("|");

const GH_WRITES = new RegExp(`\\bgh\\s+(issue|pr)\\s+(?:${GH_WRITE_VERBS.join("|")})\\s+(\\d+)\\b([^\\n;&|]*)`, "g");

/** Another repository's clone, named in a command: its `gh issue edit 187` is that repository's 187, not the primary's. */
const OTHER_CLONE = /agent-org|screenreader-worker|documents/;

/** The tools that write a file; a path under `/tmp/` is a scratch note (a comment body staged for `--body-file`), not the repository. */
const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const SCRATCH_PATH = /^\/tmp\//;

const GIT_WRITES = /\bgit\s+(?:-C\s+\S+\s+)?(?:commit|push)\b/;

/** A `gh` at the start of a simple command: after a line start, `;`, `&`, `|`, `(`, `$(` or a backtick, as `gh issue view` or `gh api`. */
const GH_COMMAND = /(?:^|[;&|(]\s*|\n\s*|\$\(\s*|`)gh\s+[a-z]/g;

type Owner = (at: number) => { id: string | null; row: number | null; pr: number | null; repo: string | null; rows?: number[]; prs?: number[]; cause: string | null; causeKey: string | null };

/**
 * One turn per `message.id`, from its last record. `priorAt` is the time of the record before this read began, for the wall-clock of a turn that is the first thing in it, and `sinceCall`
 * what that read left of the call this one's first message may follow (`sinceLastAssistant`).
 */
function turnsOf({ records, groups, session, transcript, owner, priorAt, sinceCall, rowRepo, before: callsBefore }: { records: Rec[]; groups: MessageGroup[]; session: string; transcript: string; owner: Owner; priorAt: number | null; sinceCall: Rec[]; rowRepo: string; before: Map<string, CallBefore>; }): TraceEvent[] {
  const timeBefore = recordBefore(records, priorAt);
  const timeline = [...sinceCall, ...records];
  const assistantAt = assistantBefore(timeline, priorAt);
  return groups.map(({ id: messageId, first, last, record }) => {
    const endedAt = records[last].at;
    const previous = timeBefore[first];
    const tokens = tokensOf(record.message.usage);
    const own = owner(endedAt);
    const blocks = blocksOf(records, { id: messageId, first, last });
    const inTimeline = sinceCall.length + first;
    const toolMs = toolMsBefore(timeline, inTimeline, assistantAt[inTimeline]);
    const { toolRead = null, toolCall = null } = callsBefore.get(messageId) ?? {};
    return {
      id: `turn:${messageId}`, kind: "turn", source: "transcript", at: endedAt, session, transcript, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own), cause: own.cause,
      causeKey: own.causeKey, wakeId: own.id, model: record.message.model, tokens, costUsd: costOf(record.message.model, tokens), toolRead,
      wallClockMs: previous !== null && !Number.isNaN(endedAt) ? Math.max(0, endedAt - previous) : null, toolMs, toolCall: toolMs === null ? null : toolCall,
      sidechain: record.isSidechain === true, ...effortOf(record),
      ...touchesOf(blocks, rowRepo), repoWrite: repoWriteOf(blocks), ghCommands: ghCommandsOf(blocks),
    };
  });
}

/**
 * How many `gh` commands a turn's Bash calls name (agent-org#487), counted off the command text. It is what `wakeOutcomes` sets against the ledger: a turn that issued `gh` commands and a
 * window the ledger holds no call of that session in is a window the ledger did not record, which is no proof the session did nothing. Counts a `gh` named inside a quoted body too, which
 * can only make a window `null`. ABSENT on a turn stored before the reader, never 0.
 * @param blocks the records of one API message
 */
export function ghCommandsOf(blocks: Rec[]): number {
  let count = 0;
  for (const { record } of blocks) {
    (Array.isArray(record?.message?.content) ? record.message.content : []).forEach((block: any) => {
      if (block?.type === "tool_use" && typeof block.input?.command === "string") count += block.input.command.match(GH_COMMAND)?.length ?? 0;
    });
  }
  return count;
}

/**
 * Whether a turn WROTE TO THE REPOSITORY (agent-org#487): a file tool outside `/tmp/`, or a Bash `git commit` / `git push`, read off its tool calls. A `gh` write is `touchesOf`'s and the
 * ledger's, not this. A lower bound: a script or a `sed -i` that writes a file is not seen. It is stored as `true` OR `false` on every turn the reader builds, so a turn stored before it
 * (the field ABSENT) is told from one that wrote nothing, which `wakeOutcomes` needs to refuse `no-op`.
 * @param blocks the records of one API message
 */
export function repoWriteOf(blocks: Rec[]): boolean {
  return blocks.some(({ record }) => (Array.isArray(record?.message?.content) ? record.message.content : []).some((block: any) => {
    if (block?.type !== "tool_use") return false;
    if (FILE_TOOLS.has(block.name)) return !SCRATCH_PATH.test(String(block.input?.file_path ?? block.input?.notebook_path ?? ""));
    return typeof block.input?.command === "string" && GIT_WRITES.test(block.input.command);
  }));
}

/**
 * The rows and pull requests of the primary repository a turn WROTE to with `gh issue|pr <verb> <n>` (INFERRED from the command text: the harness records no cwd for a
 * command, so a command that names another clone or another `--repo` is left out, and a `gh api` write is not read). Present only when the turn wrote to one.
 * @param blocks the records of one API message
 */
export function touchesOf(blocks: Rec[], rowRepo: string): { touchedRows?: number[]; touchedPrs?: number[]; } {
  const writes = blocks.flatMap(({ record }) => (Array.isArray(record?.message?.content) ? record.message.content : [])).flatMap((block: any) => ghWritesOf(block, rowRepo));
  const rows = new Set(writes.filter(({ noun }) => noun === "issue").map(({ number }) => number));
  const prs = new Set(writes.filter(({ noun }) => noun === "pr").map(({ number }) => number));
  return { ...(rows.size > 0 ? { touchedRows: [...rows].sort((a, b) => a - b) } : {}), ...(prs.size > 0 ? { touchedPrs: [...prs].sort((a, b) => a - b) } : {}) };
}

function ghWritesOf(block: any, rowRepo: string): { noun: string; number: number; }[] {
  const command = block?.type === "tool_use" && typeof block.input?.command === "string" ? block.input.command : "";
  if (OTHER_CLONE.test(command)) return [];
  const here = [...command.matchAll(GH_WRITES)].filter(([, , , rest]) => namesNoOtherRepo(rest, rowRepo));
  return here.map(([, noun, number]) => ({ noun, number: Number(number) }));
}

function namesNoOtherRepo(rest: string, rowRepo: string) {
  const repoFlag = /(?:--repo|-R)[ =](\S+)/.exec(rest)?.[1];
  return !repoFlag || repoFlag === rowRepo;
}

/**
 * The effort a turn ran at, as the transcript record names it: `perTurnEffort` (the turn's own) before `effort` (the session's). MEASURED on Claude Code 2.1.296, where the two agree on
 * every one of 43,000+ assistant records and neither is on a record an older client wrote. Present only when the record carried one: an absent effort is unknown, never `low`.
 */
function effortOf(record: any): { effort?: string } {
  const named = [record?.perTurnEffort, record?.effort].find((value) => typeof value === "string" && value !== "");
  return named === undefined ? {} : { effort: named };
}

/** The tools whose results the report calls READ tokens. */
const READ_TOOLS = ["Read", "Grep", "Glob"];

/** What the message before a turn, in its thread, did: the calls it made (`toolCall`) and what their results cost the window (`toolRead`). */
type CallBefore = { toolRead: ToolRead | null; toolCall: ToolCall | null };

/**
 * For each message, the calls of the message before it and what their results cost the window (`toolCall` and `toolRead`, defined in `DEFINITIONS`): a turn is sent the whole window
 * again, so the growth since the message before it, less that message's own output, is what the results (and the few tokens of framing around them) added. A thread is its own sequence:
 * a subagent's messages are not between the main thread's. `carried` is what the read before this one left, so a resumed read derives its first turn the way one read of the whole file would have.
 * @param input the read's records and message groups, where the settled records end and what the read before it left
 * @param input.records the read's records, oldest first
 * @param input.groups the read's messages, one group per API message
 * @param input.end where the settled records end
 * @param input.carried what the read before this one left, per thread, or null: a resumed read then derives its first turn the way one read of the whole file would have
 */
function callsBeforeOf({ records, groups, end, carried }: { records: Rec[]; groups: MessageGroup[]; end: number; carried: { main: Previous | null; side: Previous | null; } | null; }): { byMessage: Map<string, CallBefore>; previous: { main: Previous | null; side: Previous | null; }; } {
  const previous = { main: carried?.main ?? null, side: carried?.side ?? null };
  const lastAt = { main: -1, side: -1 };
  const byMessage: Map<string, CallBefore> = new Map();
  const readAndAdvance = (group: MessageGroup): CallBefore => {
    const thread = group.record.isSidechain === true ? "side" : "main";
    const prior = previous[thread];
    const clean = prior !== null && prior.clean && onlyToolResults(records, { from: lastAt[thread] + 1, to: group.first, side: thread === "side" });
    const tokens = tokensOf(group.record.message.usage);
    previous[thread] = { window: windowOf(tokens), output: tokens.output, ...callsMade(records, group), clean: true };
    lastAt[thread] = group.last;
    if (prior === null) return { toolRead: null, toolCall: null };
    return { toolRead: toolReadOf(prior, { window: windowOf(tokens), clean }), toolCall: prior.tools.length === 0 ? null : { tools: prior.tools, commands: prior.commands } };
  };
  for (const group of groups) byMessage.set(group.id, readAndAdvance(group));
  for (const thread of ["main", "side"] as const) {
    const last = previous[thread];
    if (last !== null) previous[thread] = { ...last, clean: (lastAt[thread] >= 0 || last.clean) && onlyToolResults(records, { from: lastAt[thread] + 1, to: end, side: thread === "side" }) };
  }
  return { byMessage, previous };
}

/** @param tokens the window a turn was sent: everything on the input side */
const windowOf = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

/** The calls a message made: the tool of each, one name per call, and the command head of each `Bash` call. */
function callsMade(records: Rec[], group: MessageGroup): ToolCall {
  const calls = blocksOf(records, group)
    .flatMap(({ record }) => (Array.isArray(record.message.content) ? record.message.content : []))
    .filter((block: { type?: string; }) => block?.type === "tool_use");
  return {
    tools: calls.map((call: { name?: string; }) => String(call.name)),
    commands: calls.filter((call: { name?: string; }) => call.name === "Bash").map((call: { input?: { command?: unknown; }; }) => commandHead(String(call.input?.command ?? ""))),
  };
}

/** The records of one API message: `first` to `last` may hold other records between its blocks. */
function blocksOf(records: Rec[], { id, first, last }: { id: string; first: number; last: number; }): Rec[] {
  return records.slice(first, last + 1).filter(({ record }) => record?.message?.id === id);
}

/** Whether the records in `[from, to)` of one side (main thread or a subagent's) hold only tool results: a prompt, an order or a compaction summary there means the window grew by more than the results. */
function onlyToolResults(records: Rec[], { from, to, side }: { from: number; to: number; side: boolean; }) {
  return records.slice(from, to).every(({ record }) => record?.type !== "user" || (record.isSidechain === true) !== side || holdsToolResult(record));
}

/** @param prior the message before @returns `null` when that message called no read tool */
function toolReadOf(prior: Previous, { window, clean }: { window: number; clean: boolean; }): ToolRead | null {
  if (!prior.tools.some((tool) => READ_TOOLS.includes(tool))) return null;
  const distinct = [...new Set(prior.tools)];
  const grown = window - prior.window - prior.output;
  return { tool: distinct.length === 1 ? (distinct[0] as "Read" | "Grep" | "Glob") : "mixed", tokens: clean && grown >= 0 ? grown : null };
}

/** For each position, the time of the last record before it that has one, in one pass (a search per message was quadratic in the file). */
function recordBefore(records: Rec[], priorAt: number | null) {
  let latest = priorAt;
  return records.map(({ at }) => {
    const before = latest;
    if (!Number.isNaN(at)) latest = at;
    return before;
  });
}

/** For each position, the time of the last ASSISTANT record before it (`priorAt` before the first one of this read), in one pass: where a tool call's run begins. */
function assistantBefore(records: Rec[], priorAt: number | null) {
  let latest = priorAt;
  return records.map(({ at, record }) => {
    const before = latest;
    if (record?.type === "assistant" && !Number.isNaN(at)) latest = at;
    return before;
  });
}

/**
 * How long the tool call that precedes the message at `first` ran: from `startedAt`, the last block of the message that made the call, to the latest tool result before this
 * message (parallel calls answer one by one). `null` when the records before the message are not tool results: a user record that is anything else (an order, a prompt) means
 * no tool ran, and nothing known about `startedAt` means nobody can say when it began. Records of other kinds (attachments, titles) are the harness's and are stepped over.
 * @param records the records before the message, among which the tool results that answered the call sit
 * @param first position of the message's first block
 * @param startedAt the last block of the message that made the call, or null when nothing is known about when it began
 */
function toolMsBefore(records: Rec[], first: number, startedAt: number | null): number | null {
  const answers = userRecordsBefore(records, first);
  if (!answers.every(({ record }) => holdsToolResult(record))) return null;
  const times = answers.map(({ at }) => at).filter((at) => !Number.isNaN(at));
  return startedAt === null || times.length === 0 ? null : Math.max(0, times.reduce((latest, at) => Math.max(latest, at)) - startedAt);
}

const holdsToolResult = (record: any): boolean => Array.isArray(record.message?.content) && record.message.content.some((block: { type?: string; }) => block?.type === "tool_result");

/** The user records of `records` between position `first` and the assistant record before it. */
function userRecordsBefore(records: Rec[], first: number): Rec[] {
  const users: Rec[] = [];
  for (let position = first - 1; position >= 0 && records[position].record?.type !== "assistant"; position--) {
    if (records[position].record?.type === "user") users.push(records[position]);
  }
  return users;
}

/**
 * One event per compaction summary record. THE TRANSCRIPT HOLDS NO USAGE FOR THE CALL THAT WROTE IT (a11ign/agent-org#478, measured: 0 of 1,351 compactions have a record with
 * `usage` between `compact_boundary`'s start and the summary, and the summary is a `user` record), so the event is born `unmeasured`; `measureCompactions` fills it from Claude
 * Code's own `api_request` when the exporter saw the call. `transcript` is the id that request names as its `session.id`.
 */
function compactionsOf(records: { index: number; at: number; record: any; }[], session: string, owner: Owner, transcript: string): TraceEvent[] {
  return records.filter(({ record }) => record?.isCompactSummary === true && !Number.isNaN(Date.parse(record.timestamp))).map(({ at }) => {
    const own = owner(at);
    return { id: `compaction:${session}:${at}`, kind: "compaction", source: "transcript", at, session, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own),
      cause: own.cause, causeKey: own.causeKey, wakeId: own.id, transcript, costUsd: null, unmeasured: NO_USAGE_RECORD };
  });
}

/** The several subjects a wake's key named, as event fields: present only when it named several, so an event with one subject is the shape it always was. */
const listedBy = ({ rows, prs }: { rows?: number[]; prs?: number[]; }) => ({ ...(rows ? { rows } : {}), ...(prs ? { prs } : {}) });
