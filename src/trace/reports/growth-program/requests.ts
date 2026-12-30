/**
 * Every request of a transcript with its growth, read against the previous request of its thread.
 */

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import type { ContentBlock, TranscriptRecord } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Rec } from "../../store.ts";
import { readRecords } from "../../store.ts";
import type { Growth, Message, Request, StepInput, StepResult, ThreadSpan,ThreadState, ThreadStates, Writer, WriterInput } from "../growth.types.ts";
import { MIXED, NOT_DERIVABLE, PROMPT,START_OF_WINDOW } from "./labels.ts";
import { messagesOf } from "./messages.ts";

/** `tools` are the tools one request called. */
const toolLabel = (tools: string[]): string => {
  const distinct = [...new Set(tools)];
  return distinct.length === 1 ? distinct[0] : MIXED;
};

const requestOf = (session: string, message: Message, fields: Partial<Request>): Request => ({
  session, thread: message.thread, id: message.id, at: message.at, cacheRead: message.cacheRead, growth: null, reason: null, tool: null, calls: [], commands: [], ...fields,
});

/**
 * Every request of a transcript with its growth. `session` names the seat; a request's growth is read against the previous request of ITS thread, so a subagent's are not between the parent's.
 * `text` is one transcript.
 * The parent pays for a subagent only through the tool result it returns, which is attributed to `Agent`.
 */
export function requestsOf(text: string, session: string): Request[] {
  const { records } = readRecords(text);
  const states: ThreadStates = { main: null, side: null };
  return messagesOf(records).map((message) => {
    const { request, next } = stepOf({ records, session, state: states[message.thread], message });
    states[message.thread] = next;
    return request;
  });
}

function stepOf({ records, session, state, message }: StepInput): StepResult {
  const reset = state === null ? NOT_DERIVABLE.FIRST : breakBetween(records, { from: state.prior.last, to: message.first, side: message.thread === "side" });
  if (state === null || reset !== null) {
    return { request: requestOf(session, message, { reason: reset }), next: { prior: message, writer: START_OF_WINDOW, writerCalls: [], writerCommands: [], priorShrank: false } };
  }
  const { growth, reason } = growthOf(state, message);
  return {
    request: requestOf(session, message, { growth, reason, tool: growth === null ? null : state.writer, calls: growth === null ? [] : state.writerCalls, commands: growth === null ? [] : state.writerCommands }),
    next: { prior: message, ...writerOf(records, { prior: state.prior, message }), priorShrank: reason === NOT_DERIVABLE.SHRANK },
  };
}

/**
 * The request's growth and its reason, given the thread's state.
 * @param state the thread's state before this request
 * @param message this request
 */
function growthOf(state: ThreadState, message: Message): Growth {
  const delta = message.cacheRead - state.prior.cacheRead;
  if (delta < 0) return { growth: null, reason: NOT_DERIVABLE.SHRANK };
  if (state.priorShrank) return { growth: null, reason: NOT_DERIVABLE.REWRITTEN };
  return { growth: delta, reason: null };
}

/**
 * What caused the tokens that `message` is the first to be written at: the tool called by the request before it when only that tool's results came between, else a prompt.
 * @param records the transcript records
 * @param input the prior request and this one
 * @param input.prior the request before this one
 * @param input.message this request
 */
function writerOf(records: Rec[], { prior, message }: WriterInput): Writer {
  const clean = prior.tools.length > 0 && onlyToolResults(records, { from: prior.last, to: message.first, side: message.thread === "side" });
  return clean
    ? { writer: toolLabel(prior.tools), writerCalls: [...new Set(prior.tools)].toSorted(compareCodeUnits), writerCommands: prior.commands }
    : { writer: PROMPT, writerCalls: [], writerCommands: [] };
}

/**
 * Whether the records of one thread between two messages hold only tool results (a prompt, an order or a summary there means the window grew by more than a tool's result).
 * Kept beside its twin in `store.ts` because that one is private to it.
 * @param records the transcript records
 * @param input the window's two ends, and whose thread it is
 * @param input.from the position of the record that ends the earlier message
 * @param input.to the position of the record the later message starts at
 * @param input.side whether the thread is a subagent's
 */
function onlyToolResults(records: Rec[], { from, to, side }: ThreadSpan) {
  return records.slice(from + 1, to).every(({ record }) => record?.type !== "user" || isSideRecord(record) !== side
    || (Array.isArray(record.message?.content) && record.message.content.some((block: ContentBlock) => block?.type === "tool_result")));
}

/**
 * A marker resets the window of the thread it is written in: a subagent has a window of its own, so the parent's compaction does not reset it and its compaction does not reset the parent.
 * `span` is the records strictly between two messages of one thread.
 * @param records the transcript records
 * @param input the window's two ends, and whose thread it is
 * @param input.from the position of the record that ends the earlier message
 * @param input.to the position of the record the later message starts at
 * @param input.side whether the thread is a subagent's
 */
function breakBetween(records: Rec[], { from, to, side }: ThreadSpan): string | null {
  const span = records.slice(from + 1, to);
  for (const { record } of span) {
    const found = isSideRecord(record) === side ? windowBreak(record) : null;
    if (found !== null) return found;
  }
  return null;
}

/**
 * Whether a record belongs to a subagent's thread.
 * @param record the transcript record
 */
const isSideRecord = (record: TranscriptRecord): boolean => record?.isSidechain === true;

/**
 * Whether the record replaces the window: a compaction summary, the harness's boundary marker, or the echo of a `/clear`
 * @param record the transcript record
 */
function windowBreak(record: TranscriptRecord) {
  const isCompacted = record?.isCompactSummary === true || (record?.type === "system" && record.subtype === "compact_boundary");
  if (isCompacted) return NOT_DERIVABLE.AFTER_COMPACTION;
  const content = record?.message?.content;
  return typeof content === "string" && record?.type === "user" && content.includes("<command-name>/clear</command-name>") ? NOT_DERIVABLE.AFTER_CLEAR : null;
}
