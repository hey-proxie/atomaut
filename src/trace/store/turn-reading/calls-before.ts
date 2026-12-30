/**
 * For each message, the calls of the message before it and what their results cost the window.
 */

import type { Tokens } from "../../../ticket-mode/outcomes/index.types.ts";
import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import { tokensOf } from "../../../ticket-mode/outcomes/tokens.ts";
import type { Previous } from "../../ingest/ingest-state.types.ts";
import { commandHead } from "../../shell-commands/command-head.ts";
import type { ToolCall, ToolRead } from "../index.types.ts";
import type { MessageGroup, TypedBlock } from "../turn-reading.types.ts";
import type { CallBefore, CallsBeforeInput, CallsBeforeResult, ClosedThreadInput, CommandCall, NamedCall, ReadAndAdvanceInput, RecordRange,Threads, ThreadState, TurnWindow } from "./calls-before.types.ts";
import { blocksOf, doesHoldToolResult } from "./message-records.ts";

/** The tools whose results the report calls READ tokens. */
const READ_TOOLS = new Set(["Read", "Grep", "Glob"]);

/** @param tokens the window a turn was sent: everything on the input side */
const windowOf = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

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
export function callsBeforeOf({ records, groups, end, carried }: CallsBeforeInput): CallsBeforeResult {
  const threads: Threads = { main: { prior: carried?.main ?? null, lastAt: -1 }, side: { prior: carried?.side ?? null, lastAt: -1 } };
  const byMessage: Map<string, CallBefore> = new Map();
  for (const group of groups) {
    const thread = group.record.isSidechain === true ? "side" : "main";
    threads[thread] = readAndAdvance(group, { records, byMessage }, threads[thread]);
  }
  return { byMessage, previous: { main: closedThread({ records, thread: "main", state: threads.main, end }), side: closedThread({ records, thread: "side", state: threads.side, end }) } };
}

function readAndAdvance(group: MessageGroup, { records, byMessage }: ReadAndAdvanceInput, { prior, lastAt }: ThreadState): ThreadState {
  const clean = prior !== null && prior.clean && onlyToolResults(records, { from: lastAt + 1, to: group.first, side: group.record.isSidechain === true });
  const tokens = tokensOf(group.record.message.usage);
  const next: Previous = { window: windowOf(tokens), output: tokens.output, ...callsMade(records, group), clean: true };
  byMessage.set(group.id, callBeforeOf(prior, { window: windowOf(tokens), clean }));
  return { prior: next, lastAt: group.last };
}

function callBeforeOf(prior: Previous | null, { window: windowNow, clean }: TurnWindow): CallBefore {
  if (prior === null) return { toolRead: null, toolCall: null };
  return { toolRead: toolReadOf(prior, { window: windowNow, clean }), toolCall: prior.tools.length === 0 ? null : { tools: prior.tools, commands: prior.commands } };
}

function closedThread({ records, thread, state, end }: ClosedThreadInput): Previous | null {
  const { prior, lastAt } = state;
  if (prior === null) return null;
  return { ...prior, clean: (lastAt >= 0 || prior.clean) && onlyToolResults(records, { from: lastAt + 1, to: end, side: thread === "side" }) };
}

/**
 * The calls a message made: the tool of each, one name per call, and the command head of each `Bash` call.
 * @param records the records of the read
 * @param group the message whose calls these are
 */
function callsMade(records: Rec[], group: MessageGroup): ToolCall {
  const calls = blocksOf(records, group)
    .flatMap(({ record }) => (Array.isArray(record.message?.content) ? record.message.content : []))
    .filter((block: TypedBlock) => block?.type === "tool_use");
  return {
    tools: calls.map((call: NamedCall) => String(call.name)),
    commands: calls.filter((call: NamedCall) => call.name === "Bash").map((call: CommandCall) => commandHead(String(call.input?.command ?? ""))),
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
function onlyToolResults(records: Rec[], { from, to, side }: RecordRange) {
  return records.slice(from, to).every(({ record }) => {
    if (record?.type !== "user") return true;
    const isSide = record.isSidechain === true;
    return isSide !== side || doesHoldToolResult(record);
  });
}

/**
 * What the message before a turn read, when it called a read tool.
 * @param prior the message before the turn
 * @param turn the turn's window, and whether the records between the two messages held only tool results
 * @param turn.window the window the turn was sent
 * @param turn.clean whether only tool results came between the two messages
 * @returns the read, or `null` when that message called no read tool
 */
function toolReadOf(prior: Previous, { window, clean }: TurnWindow): ToolRead | null {
  if (prior.tools.every((tool) => !READ_TOOLS.has(tool))) return null;
  const distinct = [...new Set(prior.tools)];
  const grown = window - prior.window - prior.output;
  return { tool: distinct.length === 1 ? (distinct[0] as "Read" | "Grep" | "Glob") : "mixed", tokens: clean && grown >= 0 ? grown : null };
}
