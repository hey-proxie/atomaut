/**
 * This module opens no file and reads no home directory; the Codex session files are read, never written.
 */
import { basename } from "node:path";

import type { TraceEvent } from "../../trace/store.ts";
import type { CodexCarry, CodexRecordAt, CodexRequest, CodexRequests, CodexSessionInput, CodexSessionRead, CodexSource, TurnEventsInput, UsageRecord } from "./codex-turns.types.ts";
import { scanRecords } from "./jsonl-records.ts";
import type { Rec, TranscriptRecord } from "./jsonl-records.types.ts";
import { costOf } from "./prices.ts";
import { subjectOfSession } from "./session-subject.ts";

/**
 * A rollout's id: the uuid ending its file name (`rollout-<time>-<uuid>.jsonl`), which is what `CODEX_THREAD_ID` holds in a shell that session started, so `plugins/github/wrapper/gh`'s id on a call names it.
 * @param file the rollout's file path
 */
export const rolloutId = (file: string) => basename(file).match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/)?.[1];

/**
 * Every turn one Codex session file holds, or the part of it from a resume point. `consumed` is how many bytes of `text` are turned into events: a final line that is
 * not JSON yet (half written) is left for the next read. `carry` is left out for a read from byte 0.
 * Codex's `input_tokens` includes `cached_input_tokens`, so `input` here is the uncached part and `cacheRead` the cached part; `output` already includes the reasoning tokens.
 * Codex has no cache write, so both write fields are 0. A rate is priced only for a model with an exact, sourced row (`gpt-5.6-luna`); any other model's cost is `null`, since a neighbour's rate would pass for a measured one.
 * @param given the text of the session file, from the resume point, and where it came from
 * @param given.text the text of the session file, or the part of it from a resume point
 * @param given.file the session file's path
 * @param given.rowRepo the repository the session's rows belong to
 * @param given.carry what the read before this one left for this one, or left out for a read from byte 0
 */
export function eventsOfCodexSession({ text, file, rowRepo, carry }: CodexSessionInput): CodexSessionRead {
  const records: Rec[] = [];
  const { unreadable, end, skipped, lines } = scanRecords(text, (record) => { records.push(record); });
  const { carried, requests } = requestsOf(records, carry, { file, rowRepo });
  const named = carried.session ?? `unnamed:${basename(file)}`;
  const subject = subjectOfSession(named, rowRepo);
  const events = turnEventsOf(requests, { file, named, subject });
  return { session: named, events, unreadable: unreadable.length, consumed: end, carry: carried, skipped, lines };
}

function requestsOf(records: Rec[], carry: CodexCarry | undefined, { file, rowRepo }: CodexSource): CodexRequests {
  let carried: CodexCarry = { session: carry?.session ?? null, model: carry?.model ?? null, inputAt: carry?.inputAt ?? null };
  const requests: CodexRequest[] = [];
  for (const { record, at } of records) {
    carried = carriedPast(carried, { record, at }, { file, rowRepo });
    if (isTokenUsage(record, at)) requests.push({ at, response: record.payload.response_id, usage: record.payload.usage, model: carried.model, since: carried.inputAt });
  }
  return { carried, requests };
}

function turnEventsOf(requests: CodexRequest[], { file, named, subject }: TurnEventsInput): TraceEvent[] {
  return requests.map(({ at, response, usage, model: used, since }) => {
    const cached = usage.cached_input_tokens ?? 0;
    const tokens = { input: Math.max(0, (usage.input_tokens ?? 0) - cached), output: usage.output_tokens ?? 0, cacheRead: cached, cacheWrite5m: 0, cacheWrite1h: 0 };
    return {
      id: `codex-turn:${response}`, kind: "turn" as const, source: "transcript" as const, at, session: named, ...(rolloutId(file) && { transcript: rolloutId(file) }), ...subject, cause: null, causeKey: null,
      wakeId: null, model: used ?? undefined, tokens, costUsd: costOf(used ?? undefined, tokens) ?? undefined, wallClockMs: since === null ? undefined : Math.max(0, at - since), sidechain: false,
      harness: "codex" as const,
    };
  });
}

function carriedPast({ session, model, inputAt }: CodexCarry, { record, at }: CodexRecordAt, { file, rowRepo }: CodexSource): CodexCarry {
  return {
    session: session === null && record.type === "session_meta" ? sessionNamed(record.payload?.cwd, file, rowRepo) : session,
    model: record.type === "turn_context" && typeof record.payload?.model === "string" ? record.payload.model : model,
    inputAt: isModelInput(record) && !Number.isNaN(at) ? at : inputAt,
  };
}

/**
 * Whether a record is a turn's usage. Codex writes one token_usage_record per model request, unique by its response id, with that request's usage alone. The `event_msg` token_count repeats these as a running total, so it is not read, since summing both would double count.
 * @param record a record of the session file
 * @param at the record's time
 */
function isTokenUsage(record: TranscriptRecord, at: number): record is UsageRecord {
  return record.type === "token_usage_record" && Boolean(record.payload?.usage) && Boolean(record.payload?.response_id) && !Number.isNaN(at);
}

/**
 * The session's name from the directory it ran in. A reviewer's session runs in `/home/agent/reviews/reviewer-<n>` (or `reviewer-<repo>-<n>`), and the last part of that directory is its name, the same name `reviewerTarget` reads for a Claude reviewer. A session in any other directory is kept as `codex:<directory>` with no row.
 * @param cwd the directory the session ran in
 * @param file the session file's path
 * @param rowRepository the repository the session's rows belong to
 */
function sessionNamed(cwd: string | undefined, file: string, rowRepository: string) {
  const name = cwd ? basename(cwd) : "";
  if (name.startsWith("reviewer-") && subjectOfSession(name, rowRepository).pr !== null) return name;
  return name ? `codex:${name}` : `unnamed:${basename(file)}`;
}

/**
 * `response_item` payloads that are sent TO the model as input: an order or developer message, or the output of a tool the model called. A turn's wall clock is inferred from the last of these to its usage record, so it includes the harness's time on the tool call before it.
 * @param record a record of the session file
 */
function isModelInput(record: TranscriptRecord) {
  const payload = record?.payload;
  if (record?.type === "event_msg") return payload?.type === "task_started";
  if (record?.type !== "response_item") return false;
  if (payload?.type === "message") return payload.role === "user" || payload.role === "developer";
  return payload?.type === "custom_tool_call_output" || payload?.type === "function_call_output";
}
