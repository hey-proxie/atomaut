/**
 * This module opens no file and reads no home directory; the Codex session files are read, never written.
 */
import { basename } from "node:path";
import { type Rec, readRecords } from "./jsonl-records.ts";
import { costOf } from "./prices.ts";
import { subjectOfSession } from "./session-subject.ts";
import type { TraceEvent } from "../../trace/store.ts";

/** what a read leaves for the one that resumes after it */
export type CodexCarry = { session: string | null; model: string | null; inputAt: number | null };

/**
 * A rollout's id: the uuid ending its file name (`rollout-<time>-<uuid>.jsonl`), which is what `CODEX_THREAD_ID` holds in a shell that session started, so `plugins/github/wrapper/gh`'s id on a call names it.
 * @param file the rollout's file path
 */
export const rolloutId = (file: string) => basename(file).match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/)?.[1];

/**
 * Every turn one Codex session file holds, or the part of it from a resume point. `consumed` is how many bytes of `text` are turned into events: a final line that is
 * not JSON yet (half written) is left for the next read. `carry` is `null` for a read from byte 0.
 * Codex's `input_tokens` includes `cached_input_tokens`, so `input` here is the uncached part and `cacheRead` the cached part; `output` already includes the reasoning tokens.
 * Codex has no cache write, so both write fields are 0. A rate is priced only for a model with an exact, sourced row (`gpt-5.6-luna`); any other model's cost is `null`, since a neighbour's rate would pass for a measured one.
 * @param given the text of the session file, from the resume point, and where it came from
 * @param given.text the text of the session file, or the part of it from a resume point
 * @param given.file the session file's path
 * @param given.rowRepo the repository the session's rows belong to
 * @param given.carry what the read before this one left for this one, or `null` for a read from byte 0
 */
export function eventsOfCodexSession({ text, file, rowRepo, carry = null }: { text: string; file: string; rowRepo: string; carry?: CodexCarry | null; }): { session: string; events: TraceEvent[]; unreadable: number; consumed: number; carry: CodexCarry; } {
  const { records, unreadable, end } = readRecords(text);
  const { carried, requests } = requestsOf(records, carry, { file, rowRepo });
  const named = carried.session ?? `unnamed:${basename(file)}`;
  const subject = subjectOfSession(named, rowRepo);
  const events = turnEventsOf(requests, { file, named, subject });
  return { session: named, events, unreadable: unreadable.length, consumed: end, carry: carried };
}

type CodexRequest = { at: number; response: string; usage: { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number }; model: string | null; since: number | null; };

function requestsOf(records: Rec[], carry: CodexCarry | null, { file, rowRepo }: { file: string; rowRepo: string }): { carried: CodexCarry; requests: CodexRequest[] } {
  let carried: CodexCarry = { session: carry?.session ?? null, model: carry?.model ?? null, inputAt: carry?.inputAt ?? null };
  const requests: CodexRequest[] = [];
  for (const { record, at } of records) {
    carried = carriedPast(carried, { record, at }, { file, rowRepo });
    if (isTokenUsage(record, at)) requests.push({ at, response: record.payload.response_id, usage: record.payload.usage, model: carried.model, since: carried.inputAt });
  }
  return { carried, requests };
}

function turnEventsOf(requests: CodexRequest[], { file, named, subject }: { file: string; named: string; subject: ReturnType<typeof subjectOfSession> }): TraceEvent[] {
  return requests.map(({ at, response, usage, model: used, since }) => {
    const cached = usage.cached_input_tokens ?? 0;
    const tokens = { input: Math.max(0, (usage.input_tokens ?? 0) - cached), output: usage.output_tokens ?? 0, cacheRead: cached, cacheWrite5m: 0, cacheWrite1h: 0 };
    return {
      id: `codex-turn:${response}`, kind: "turn" as const, source: "transcript" as const, at, session: named, ...(rolloutId(file) ? { transcript: rolloutId(file) } : {}), ...subject, cause: null, causeKey: null,
      wakeId: null, model: used ?? undefined, tokens, costUsd: costOf(used ?? undefined, tokens), wallClockMs: since === null ? null : Math.max(0, at - since), sidechain: false,
      harness: "codex" as const,
    };
  });
}

function carriedPast({ session, model, inputAt }: CodexCarry, { record, at }: { record: any; at: number }, { file, rowRepo }: { file: string; rowRepo: string }): CodexCarry {
  return {
    session: record.type === "session_meta" && session === null ? sessionNamed(record.payload?.cwd, file, rowRepo) : session,
    model: record.type === "turn_context" && typeof record.payload?.model === "string" ? record.payload.model : model,
    inputAt: isModelInput(record) && !Number.isNaN(at) ? at : inputAt,
  };
}

/**
 * Whether a record is a turn's usage. Codex writes one token_usage_record per model request, unique by its response id, with that request's usage alone. The `event_msg` token_count repeats these as a running total, so it is not read, since summing both would double count.
 * @param record a record of the session file
 * @param at the record's time
 */
function isTokenUsage(record: any, at: number) {
  return record.type === "token_usage_record" && record.payload?.usage && record.payload.response_id && !Number.isNaN(at);
}

/**
 * The session's name from the directory it ran in. A reviewer's session runs in `/home/agent/reviews/reviewer-<n>` (or `reviewer-<repo>-<n>`), and the last part of that directory is its name, the same name `reviewerTarget` reads for a Claude reviewer. A session in any other directory is kept as `codex:<directory>` with no row.
 * @param cwd the directory the session ran in
 * @param file the session file's path
 * @param rowRepo the repository the session's rows belong to
 */
function sessionNamed(cwd: string | undefined, file: string, rowRepo: string) {
  const name = cwd ? basename(cwd) : "";
  if (/^reviewer-/.test(name) && subjectOfSession(name, rowRepo).pr !== null) return name;
  return name ? `codex:${name}` : `unnamed:${basename(file)}`;
}

/**
 * `response_item` payloads that are sent TO the model as input: an order or developer message, or the output of a tool the model called. A turn's wall clock is inferred from the last of these to its usage record, so it includes the harness's time on the tool call before it.
 * @param record a record of the session file
 */
function isModelInput(record: any) {
  const payload = record?.payload;
  if (record?.type === "event_msg") return payload?.type === "task_started";
  if (record?.type !== "response_item") return false;
  if (payload?.type === "message") return payload.role === "user" || payload.role === "developer";
  return payload?.type === "custom_tool_call_output" || payload?.type === "function_call_output";
}
