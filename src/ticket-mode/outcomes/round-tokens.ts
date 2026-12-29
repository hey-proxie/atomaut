// @ts-check

import { existsSync, readFileSync } from "node:fs";

import { levelLine } from "../../lib/text/level-line.ts";
import type { CutLine, ModelTokens, SkippedMark, Tokens, TranscriptRead, Turn } from "./index.types.ts";
import { isMostlyUnreadable, scanRecords } from "./jsonl-records.ts";
import type { SkippedLine } from "./jsonl-records.types.ts";
import type { InputOutput, TranscriptText, UsageRecord } from "./round-tokens.types.ts";
import { tokensOf } from "./tokens.ts";

/** The model a turn is filed under when its record names none. */
export const UNKNOWN_MODEL = "unknown";

const TOKEN_FIELDS = ["input", "output", "cacheRead", "cacheWrite5m", "cacheWrite1h"] as const;

const NO_TOKENS: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };

/**
 * The turns of the transcript at `file`, one per API message, and the lines that were skipped because they are not JSON. A transcript that is missing, cannot be read, or is mostly cut
 * ({@link isMostlyUnreadable}) is unreadable, with the reason: its tokens are unknown, never 0.
 * ONE API MESSAGE IS WRITTEN ONCE PER CONTENT BLOCK, each record repeating the message's usage (`src/trace/store.ts` measured 23 records for 8 messages), so a turn is one `message.id`, read from its LAST record, whose `output_tokens` is the final figure.
 * @param file the transcript's path, or null when none was found for the run's Claude session
 */
export function readTurns(file: string | null): TranscriptRead {
  if (file === null) return { unreadable: "no transcript was found for the run's Claude session" };
  if (!existsSync(file)) return { unreadable: `its transcript ${file} is missing` };
  const read = transcriptTextOf(file);
  if ("unreadable" in read) return read;
  return turnsOf(read.text, file);
}

function transcriptTextOf(file: string): TranscriptText {
  try {
    return { text: readFileSync(file, "utf8") };
  } catch (error) {
    return { unreadable: `its transcript ${file} could not be read (${(error as Error).message})` };
  }
}

function turnsOf(text: string, file: string): TranscriptRead {
  const byMessage = new Map<string, Turn>();
  const scanned = scanRecords(text, ({ record }) => {
    const turn = turnOf(record as UsageRecord | null);
    if (turn !== null) byMessage.set(turn.id, turn);
  });
  if (isMostlyUnreadable(scanned)) return { unreadable: `${scanned.skipped.length} of the ${scanned.lines} lines of its transcript ${file} are not JSON, the first at line ${scanned.skipped[0].line}` };
  return { turns: byMessage.values().toArray(), skipped: cutLines(scanned.skipped, file, "assistant") };
}

/**
 * The turn one transcript record holds, or null for one that holds none (a user's message, a tool result, a summary). PURE.
 * The usage is read with the trace store's own `tokensOf`, so the cost the trace prices and the cost an outcome record is priced at come from the same split of input, output, cache reads and cache writes.
 * @param record one parsed line of the transcript
 */
function turnOf(record: UsageRecord | null): Turn | null {
  const id = record?.type === "assistant" ? record.message?.id : undefined;
  if (id === undefined || record?.message?.usage === undefined) return null;
  return { id, at: Date.parse(record.timestamp ?? ""), model: record.message.model ?? UNKNOWN_MODEL, tokens: tokensOf(record.message.usage) };
}

/**
 * The skipped lines of the transcript at `file`, each saying whether it could have held a usage figure: it could when its type is `usageType`, the type of a line that holds one, or cannot be read. PURE.
 * @param skipped the lines that are not JSON
 * @param file the transcript's path
 * @param usageType the type of the lines that hold usage in this kind of transcript
 */
export const cutLines = (skipped: readonly SkippedLine[], file: string, usageType: string): readonly CutLine[] =>
  skipped.map(({ line, at, type }) => ({ file, line, at, canHoldUsage: type === null || type === usageType }));

/**
 * Whether what is stamped `at` belongs to a round that began after `after`; one with no readable time belongs to the first round only. PURE.
 * @param at its time
 * @param after the time the previous round ended, or undefined for the run's first round
 */
const isSince = (at: number, after: number | undefined): boolean => after === undefined || at > after;

/**
 * The lines of `skipped` that belong to the round that began after `after`, by the rule its turns are counted by, so each is one round's. PURE.
 * @param skipped the lines the transcript skipped
 * @param after the time the previous round ended, or undefined for the run's first round
 */
export const cutSince = (skipped: readonly CutLine[] = [], after: number | undefined): readonly CutLine[] => skipped.filter(({ at }) => isSince(at, after));

/** What a round or review records of the lines of `cut`, those it skipped. PURE. */
export const skippedMark = (cut: readonly CutLine[]): SkippedMark =>
  cut.length === 0 ? {} : { skippedLines: cut.length, ...(cut.some(({ canHoldUsage }) => canHoldUsage) && { lowerBound: true }) };

/**
 * The warning a board logs for the lines a round or review of `who` skipped, or nothing when it skipped none. PURE.
 * @param who the ticket, and the review when it is one
 * @param cut the lines it skipped
 */
export function skippedWarning(who: string, cut: readonly CutLine[]): string | null {
  if (cut.length === 0) return null;
  const bound = skippedMark(cut).lowerBound === true ? "its total is a lower bound" : "none could have held a usage figure";
  return levelLine(`${who}: ${cut.length} line(s) of the transcript ${cut[0].file} are not JSON and were skipped, the first at line ${cut[0].line}; ${bound}`, "warn");
}

/** `a` and `b` added field by field. PURE. */
export const addTokens = (a: Tokens, b: Tokens): Tokens => Object.fromEntries(TOKEN_FIELDS.map((field) => [field, a[field] + b[field]])) as Tokens;

/**
 * The tokens of the turns a round made: those stamped after `after`, the time the run's previous round ended, or every turn for a run's first round (`after` undefined). A turn with no
 * readable time belongs to the first round only, so a later round never takes one an earlier round counted. PURE.
 * A review round resumes the same Claude session, so its transcript holds the earlier rounds' turns too, and a resume that copies them keeps their message ids and times; counting only the turns stamped after the previous round's end gives each turn to the round that made it, once.
 * @param turns the turns of the run's transcript
 * @param after the time the previous round ended, or undefined for the run's first round
 */
export function roundTokens(turns: readonly Turn[], after: number | undefined): ModelTokens {
  const own = turns.filter(({ at }) => isSince(at, after));
  return addModelTokens(own.map(({ model, tokens }) => ({ [model]: tokens })));
}

/** Each model's tokens of `parts`, added up. PURE. */
export function addModelTokens(parts: readonly ModelTokens[]): ModelTokens {
  const sum: Record<string, Tokens> = {};
  for (const part of parts) for (const [model, tokens] of Object.entries(part)) sum[model] = addTokens(sum[model] ?? NO_TOKENS, tokens);
  return sum;
}

/**
 * The share of `tokens` the `index`th of `count` tickets of a batch carries. THE SPLIT RULE: every count is divided evenly, and the tokens left over by the division go one each
 * to the first tickets in the batch's order, so the shares are whole tokens and add up to the run's total exactly. A planning run plans its tickets together, and its transcript does not say
 * which turn was for which ticket, so an even split is the only one the transcript supports. PURE.
 */
export function batchShare(tokens: ModelTokens, index: number, count: number): ModelTokens {
  const share = (total: number): number => Math.floor(total / count) + (index < total % count ? 1 : 0);
  return Object.fromEntries(Object.entries(tokens).map(([model, each]) => [model, Object.fromEntries(TOKEN_FIELDS.map((field) => [field, share(each[field])])) as Tokens]));
}

/** The input and output of `tokens`, as a run's Properties show them: input counts cache reads and writes, which are what a run spends. PURE. */
export function inputOutputOf(tokens: ModelTokens): InputOutput {
  let all = NO_TOKENS;
  for (const part of Object.values(tokens)) all = addTokens(all, part);
  return { input: all.input + all.cacheRead + all.cacheWrite5m + all.cacheWrite1h, output: all.output };
}
