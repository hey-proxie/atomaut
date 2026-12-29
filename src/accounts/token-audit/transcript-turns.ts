/** The turns a transcript's text records, `claude`'s and `codex`'s, and the org session it belongs to. */
import type { Turn } from "../token-audit.types.ts";
import type { TranscriptRecord, TurnReader, UsageFields } from "./transcript-turns.types.ts";

/**
 * Every turn in a `codex` rollout.
 *
 * DIFFERENT FIELD NAMES FOR THE SAME FACTS, and the trap is `input_tokens`: codex reports it INCLUSIVE of
 * the cached portion, where `claude` reports the two separately. Subtracting gives the fresh count both
 * sides mean, and forgetting to would double-count every cached token on the codex side alone.
 *
 * @param text the rollout's JSONL text
 * @param session the session name the turns are reported under
 */
export function codexTurns(text: string, session: string): Turn[] {
  return turnsOf(text, (record, seen) => codexTurn(record, session, seen));
}

/**
 * One `codex` record as a Turn, or `null` when it is not a usage record or is a repeat.
 *
 * One response can be written as several records, so each response id is counted once.
 *
 * @param record one line of the rollout
 * @param session the session name the turn is reported under
 * @param seen the response ids already counted in this file, updated in place
 */
function codexTurn(record: TranscriptRecord, session: string, seen: Set<string>): Turn | null {
  if (record?.type !== "token_usage_record") return null;
  const payload = record.payload ?? {};
  if (alreadyCounted(seen, String(payload.response_id ?? payload.turn_id ?? ""))) return null;
  const usage = payload.usage ?? {};
  const cached = numberField(usage, "cached_input_tokens");
  return {
    session, model: "codex", day: String(record.timestamp ?? "").slice(0, 10) || "unknown", at: instantOf(record.timestamp),
    fresh: Math.max(0, numberField(usage, "input_tokens") - cached), cacheRead: cached, cacheWrite: numberField(usage, "cache_write_input_tokens"),
    output: numberField(usage, "output_tokens"), thinking: numberField(usage, "reasoning_output_tokens"),
  };
}

/**
 * Has this API call already been counted? Mutates `seen`, which is the point.
 *
 * ONE RESPONSE IS SEVERAL LINES -- one per content block -- and every one carries the same `usage`.
 * Measured: 3,314 lines with usage against 1,615 distinct ids. A line carrying no id is counted, because
 * dropping it under-reports where double-counting over-reports, and under-reporting is the quieter lie.
 *
 * @param seen the ids counted so far in this file, updated in place
 * @param id the API call's id, or empty when it has none
 */
function alreadyCounted(seen: Set<string>, id: string) {
  if (!id) return false;
  if (seen.has(id)) return true;
  seen.add(id);
  return false;
}

/**
 * A number from a usage object, however the product spells "absent".
 *
 * Extracted because the two readers each did eight `Number(x ?? 0)` reads inline and that alone put both
 * past `complexity` 15 -- a rule measuring branches, and `??` is a branch. One place to read a field is
 * also one place to be wrong about a field name.
 *
 * @param usage the usage object a record carries
 * @param key the field's name in it
 */
function numberField(usage: UsageFields | undefined, key: string) {
  const value = usage?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * A record's timestamp as epoch milliseconds, or `0` for one that will not parse -- never `NaN`, which
 * would make every `>=` comparison against it false and silently drop the turn from every window.
 * @param timestamp the record's timestamp, as written
 */
function instantOf(timestamp: unknown = "") {
  const at = Date.parse(String(timestamp));
  return Number.isFinite(at) ? at : 0;
}

/**
 * The Turns of one transcript: each record `turnOf` reads, kept when it is a Turn, with one `seen` set shared
 * across the whole file so a response written twice is counted once.
 *
 * @param text the transcript's JSONL text
 * @param turnOf reads one record as a Turn, or `null` when it is not one
 */
function turnsOf(text: string, turnOf: TurnReader): Turn[] {
  const turns: Turn[] = [];
  const seen: Set<string> = new Set();
  for (const record of records(text)) {
    const turn = isTranscriptRecord(record) ? turnOf(record, seen) : null;
    if (turn) turns.push(turn);
  }
  return turns;
}

const isTranscriptRecord = (record: unknown): record is TranscriptRecord => typeof record === "object" && record !== null;

/**
 * The JSONL records of a transcript, skipping blanks and anything unparseable.
 *
 * A LINE THAT WILL NOT PARSE IS SKIPPED, NOT FATAL: a transcript being written while this reads it ends
 * in a partial line, and refusing the whole file for its last byte would report a live session as silent.
 * @param text the transcript's JSONL text
 */
function* records(text: string) {
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch {
      // partial or corrupt line: skip, never fail the file
    }
  }
}

/**
 * Every turn in a `claude` transcript.
 *
 * READS THE FILE ONCE and takes the session from whichever line carries it -- the wake prompt is a user
 * message, the usage is on assistant messages, and they are different lines.
 *
 * DEDUPLICATED ON `message.id`, WITHOUT WHICH EVERY FIGURE IS ROUGHLY DOUBLE. One API response is written
 * across several JSONL lines -- one per content block, so a turn with text and two tool calls is three
 * lines -- and EVERY ONE carries the same `usage` object. Measured on one transcript: 3,314 lines with
 * usage against 1,615 distinct `message.id`s, and cache_read values arriving in identical runs of four.
 *
 * @param text the transcript's JSONL text
 * @param fallbackSession the session named when no line of the transcript names one
 */
export function claudeTurns(text: string, fallbackSession: string = "unattributed"): Turn[] {
  const session = sessionOf(text) ?? fallbackSession;
  return turnsOf(text, (record, seen) => claudeTurn(record, session, seen));
}

/**
 * One `claude` record as a Turn, or `null` when it is not a billed response or is a repeat.
 *
 * Either id identifies the API call: `requestId` agrees with `message.id` on every line measured.
 *
 * @param record one line of the transcript
 * @param session the session name the turn is reported under
 * @param seen the response ids already counted in this file, updated in place
 */
function claudeTurn(record: TranscriptRecord, session: string, seen: Set<string>): Turn | null {
  const message = record?.message;
  const usage = message?.usage;
  if (!usage || typeof usage !== "object" || alreadyCounted(seen, String(message?.id ?? record?.requestId ?? ""))) return null;
  const timestamp = record?.timestamp;
  return {
    session, model: String(message?.model ?? "unknown"), day: String(timestamp ?? "").slice(0, 10) || "unknown", at: instantOf(timestamp),
    fresh: numberField(usage, "input_tokens"), cacheRead: numberField(usage, "cache_read_input_tokens"), cacheWrite: numberField(usage, "cache_creation_input_tokens"),
    output: numberField(usage, "output_tokens"), thinking: numberField(usage.output_tokens_details, "thinking_tokens"),
  };
}

/**
 * The org session a transcript belongs to, from the wake prompt's own words, or `null`.
 *
 * The wake prompt is the only link from a transcript to a session: the working directory names a worktree, which is a row and not an agent. A transcript with no such line is reported as unattributed.
 *
 * Both spellings are read, since a transcript written before the header changed still opens on the old phrase; when a text holds both, the one that comes first is the delivery's own, because the header is the first thing a delivery writes.
 * @param text the transcript's JSONL text
 */
export function sessionOf(text: string) {
  const found = [/You are `([a-z0-9-]+)`/, /\[(?:order:\S+ )?session:([a-z0-9-]+)[ \]]/]
    .map((pattern) => pattern.exec(text))
    .filter((m) => m !== null)
    .toSorted((a, b) => a.index - b.index);
  return found.length > 0 ? found[0][1] : null;
}
