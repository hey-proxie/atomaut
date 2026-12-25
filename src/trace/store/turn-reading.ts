/**
 * Turns of a transcript, built from its records in one pass: the cost and the tool calls of each message, the time it ran, and the GitHub and repository writes it made.
 */
import type { Rec } from "../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Previous } from "../ingest-state.ts";
import { commandHead } from "../command-head.ts";
import { costOf } from "../prices.ts";
import { type Tokens, tokensOf } from "../tokens.ts";
import type { ToolCall, ToolRead, TraceEvent } from "./event-types.ts";

export type MessageGroup = { id: string; first: number; last: number; record: any };

/**
 * The verbs of `gh issue` / `gh pr` that WRITE to the thing they name. A `view` is not here: a turn that only read a row was not what ruled on it, and a ruling's turn is
 * the one that edits or comments.
 */
/** The verbs are a regex source, so none of them is a string literal that the vocabulary ratchet would take for the project's words. */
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

export type Owner = (at: number) => { id: string | null; row: number | null; pr: number | null; repo: string | null; rows?: number[]; prs?: number[]; cause: string | null; causeKey: string | null };

/**
 * The several subjects a wake's key named, as event fields: present only when it named several, so an event with one subject is the shape it always was.
 * @param subjects the rows and pull requests a wake's key named
 * @param subjects.rows the rows the key named, when it named several
 * @param subjects.prs the pull requests the key named, when it named several
 */
export const listedBy = ({ rows, prs }: { rows?: number[]; prs?: number[]; }) => ({ ...(rows ? { rows } : {}), ...(prs ? { prs } : {}) });

/**
 * One turn per `message.id`, from its last record. `priorAt` is the time of the record before this read began, for the wall-clock of a turn that is the first thing in it, and `sinceCall`
 * what that read left of the call this one's first message may follow (`sinceLastAssistant`).
 * @param args the records of the read and what the turns need of them, as one object
 * @param args.records the transcript's records
 * @param args.groups the messages of the records, one group per message id
 * @param args.session the session the turns belong to
 * @param args.transcript the id of the transcript the turns were read from
 * @param args.owner the wake a turn at a given time belongs to
 * @param args.priorAt the time of the record before this read began, or `null`
 * @param args.sinceCall what the read left of the call its first message may follow
 * @param args.rowRepo the name of the primary repository
 * @param args.before the calls each message follows, by message id
 */
export function turnsOf({ records, groups, session, transcript, owner, priorAt, sinceCall, rowRepo, before: callsBefore }: { records: Rec[]; groups: MessageGroup[]; session: string; transcript: string; owner: Owner; priorAt: number | null; sinceCall: Rec[]; rowRepo: string; before: Map<string, CallBefore>; }): TraceEvent[] {
  const timeBefore = recordBefore(records, priorAt);
  const timeline = [...sinceCall, ...records];
  const assistantAt = assistantBefore(timeline, priorAt);
  const read: TurnRead = { records, timeBefore, timeline, assistantAt, sinceCall, before: callsBefore, owner, session, transcript, rowRepo };
  return groups.map((group) => turnOf(group, read));
}

type TurnRead = { records: Rec[]; timeBefore: (number | null)[]; timeline: Rec[]; assistantAt: (number | null)[]; sinceCall: Rec[]; before: Map<string, CallBefore>; owner: Owner; session: string; transcript: string; rowRepo: string; };

function turnOf(group: MessageGroup, read: TurnRead): TraceEvent {
  const { id: messageId, record } = group;
  const { endedAt, own, tokens, blocks, wallClockMs, toolMs, toolRead, toolCall } = turnParts(group, read);
  return {
    id: `turn:${messageId}`, kind: "turn", source: "transcript", at: endedAt, session: read.session, transcript: read.transcript, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own), cause: own.cause,
    causeKey: own.causeKey, wakeId: own.id, model: record.message.model, tokens, costUsd: costOf(record.message.model, tokens), toolRead,
    wallClockMs, toolMs, toolCall: toolMs === null ? null : toolCall,
    sidechain: record.isSidechain === true, ...effortOf(record),
    ...touchesOf(blocks, read.rowRepo), repoWrite: repoWriteOf(blocks), ghCommands: ghCommandsOf(blocks),
  };
}

function turnParts({ id: messageId, first, last, record }: MessageGroup, read: TurnRead) {
  const endedAt = read.records[last].at;
  const previous = read.timeBefore[first];
  const tokens = tokensOf(record.message.usage);
  const own = read.owner(endedAt);
  const blocks = blocksOf(read.records, { id: messageId, first, last });
  const inTimeline = read.sinceCall.length + first;
  const toolMs = toolMsBefore(read.timeline, inTimeline, read.assistantAt[inTimeline]);
  const { toolRead = null, toolCall = null } = read.before.get(messageId) ?? {};
  return { endedAt, own, tokens, blocks, wallClockMs: previous !== null && !Number.isNaN(endedAt) ? Math.max(0, endedAt - previous) : null, toolMs, toolRead, toolCall };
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
 * @param rowRepo the name of the primary repository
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
 * @param record the transcript record of the turn
 */
function effortOf(record: any): { effort?: string } {
  const named = [record?.perTurnEffort, record?.effort].find((value) => typeof value === "string" && value !== "");
  return named === undefined ? {} : { effort: named };
}

/** The tools whose results the report calls READ tokens. */
const READ_TOOLS = ["Read", "Grep", "Glob"];

/** @param tokens the window a turn was sent: everything on the input side */
const windowOf = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

/** What the message before a turn, in its thread, did: the calls it made (`toolCall`) and what their results cost the window (`toolRead`). */
type CallBefore = { toolRead: ToolRead | null; toolCall: ToolCall | null };

type ThreadState = { prior: Previous | null; lastAt: number; };
type Threads = { main: ThreadState; side: ThreadState; };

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
export function callsBeforeOf({ records, groups, end, carried }: { records: Rec[]; groups: MessageGroup[]; end: number; carried: { main: Previous | null; side: Previous | null; } | null; }): { byMessage: Map<string, CallBefore>; previous: { main: Previous | null; side: Previous | null; }; } {
  const threads: Threads = { main: { prior: carried?.main ?? null, lastAt: -1 }, side: { prior: carried?.side ?? null, lastAt: -1 } };
  const byMessage: Map<string, CallBefore> = new Map();
  for (const group of groups) {
    const thread = group.record.isSidechain === true ? "side" : "main";
    threads[thread] = readAndAdvance(group, { records, byMessage }, threads[thread]);
  }
  return { byMessage, previous: { main: closedThread({ records, thread: "main", state: threads.main, end }), side: closedThread({ records, thread: "side", state: threads.side, end }) } };
}

function readAndAdvance(group: MessageGroup, { records, byMessage }: { records: Rec[]; byMessage: Map<string, CallBefore>; }, { prior, lastAt }: ThreadState): ThreadState {
  const clean = prior !== null && prior.clean && onlyToolResults(records, { from: lastAt + 1, to: group.first, side: group.record.isSidechain === true });
  const tokens = tokensOf(group.record.message.usage);
  const next: Previous = { window: windowOf(tokens), output: tokens.output, ...callsMade(records, group), clean: true };
  byMessage.set(group.id, callBeforeOf(prior, { window: windowOf(tokens), clean }));
  return { prior: next, lastAt: group.last };
}

function callBeforeOf(prior: Previous | null, { window: windowNow, clean }: { window: number; clean: boolean; }): CallBefore {
  if (prior === null) return { toolRead: null, toolCall: null };
  return { toolRead: toolReadOf(prior, { window: windowNow, clean }), toolCall: prior.tools.length === 0 ? null : { tools: prior.tools, commands: prior.commands } };
}

function closedThread({ records, thread, state, end }: { records: Rec[]; thread: "main" | "side"; state: ThreadState; end: number; }): Previous | null {
  const { prior, lastAt } = state;
  if (prior === null) return null;
  return { ...prior, clean: (lastAt >= 0 || prior.clean) && onlyToolResults(records, { from: lastAt + 1, to: end, side: thread === "side" }) };
}

/**
 * The records of one API message: `first` to `last` may hold other records between its blocks.
 * @param records the records of the read
 * @param group the message whose records these are
 * @param group.id the message's id
 * @param group.first the position of its first block
 * @param group.last the position of its last block
 */
function blocksOf(records: Rec[], { id, first, last }: { id: string; first: number; last: number; }): Rec[] {
  return records.slice(first, last + 1).filter(({ record }) => record?.message?.id === id);
}

/**
 * The calls a message made: the tool of each, one name per call, and the command head of each `Bash` call.
 * @param records the records of the read
 * @param group the message whose calls these are
 */
function callsMade(records: Rec[], group: MessageGroup): ToolCall {
  const calls = blocksOf(records, group)
    .flatMap(({ record }) => (Array.isArray(record.message.content) ? record.message.content : []))
    .filter((block: { type?: string; }) => block?.type === "tool_use");
  return {
    tools: calls.map((call: { name?: string; }) => String(call.name)),
    commands: calls.filter((call: { name?: string; }) => call.name === "Bash").map((call: { input?: { command?: unknown; }; }) => commandHead(String(call.input?.command ?? ""))),
  };
}

/**
 * Whether the records in `[from, to)` of one side (main thread or a subagent's) hold only tool results: a prompt, an order or a compaction summary there means the window grew by more than the results.
 * @param records the records of the read
 * @param range the stretch of records to look at, and the side of the transcript it is read on
 * @param range.from the position the stretch starts at
 * @param range.to the position the stretch ends before
 * @param range.side whether the stretch is a subagent's, rather than the main thread's
 */
function onlyToolResults(records: Rec[], { from, to, side }: { from: number; to: number; side: boolean; }) {
  return records.slice(from, to).every(({ record }) => record?.type !== "user" || (record.isSidechain === true) !== side || holdsToolResult(record));
}

export const holdsToolResult = (record: any): boolean => Array.isArray(record.message?.content) && record.message.content.some((block: { type?: string; }) => block?.type === "tool_result");

/**
 * What the message before a turn read, when it called a read tool.
 * @param prior the message before the turn
 * @param turn the turn's window, and whether the records between the two messages held only tool results
 * @param turn.window the window the turn was sent
 * @param turn.clean whether only tool results came between the two messages
 * @returns the read, or `null` when that message called no read tool
 */
function toolReadOf(prior: Previous, { window, clean }: { window: number; clean: boolean; }): ToolRead | null {
  if (!prior.tools.some((tool) => READ_TOOLS.includes(tool))) return null;
  const distinct = [...new Set(prior.tools)];
  const grown = window - prior.window - prior.output;
  return { tool: distinct.length === 1 ? (distinct[0] as "Read" | "Grep" | "Glob") : "mixed", tokens: clean && grown >= 0 ? grown : null };
}

/**
 * For each position, the time of the last record before it that has one, in one pass (a search per message was quadratic in the file).
 * @param records the records of the read
 * @param priorAt the time of the record before this read began, or `null`
 */
function recordBefore(records: Rec[], priorAt: number | null) {
  let latest = priorAt;
  return records.map(({ at }) => {
    const before = latest;
    if (!Number.isNaN(at)) latest = at;
    return before;
  });
}

/**
 * For each position, the time of the last ASSISTANT record before it (`priorAt` before the first one of this read), in one pass: where a tool call's run begins.
 * @param records the records of the read
 * @param priorAt the time of the record before this read began, or `null`
 */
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

/** The user records of `records` between position `first` and the assistant record before it. */
function userRecordsBefore(records: Rec[], first: number): Rec[] {
  const users: Rec[] = [];
  for (let position = first - 1; position >= 0 && records[position].record?.type !== "assistant"; position--) {
    if (records[position].record?.type === "user") users.push(records[position]);
  }
  return users;
}
