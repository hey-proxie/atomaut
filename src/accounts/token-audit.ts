#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: token-audit -- what the org actually spent, read from the transcripts it already writes.
/**
 * It calls no API: it reads the transcripts `claude` and `codex` already write.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import type { Roots, Turn, TurnKey, TurnReader, TurnsOfText, TurnTotals } from "./token-audit.types.ts";

/** `0` a report was produced; `2` nothing could be read, which is NOT an org that spent nothing. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export const EXIT = { REPORTED: 0, CANNOT_ASK: 2 };

/**
 * Prints the spend by day, model and session. Cache reads bill at a fraction of fresh input, so a figure that sums `input_tokens` and ignores `cache_read_input_tokens` is wrong by more than an order of magnitude, in the flattering direction.
 * A cache read rate that is not overwhelming would mean the two-minute cadence is buying nothing, since the tick keeps prefixes warm.
 * Codex rollouts carry no org session name, since they are the reviewers and their prompt comes through herdr rather than `addressed()`, so they are named `codex-reviewers`.
 */
function main() {
  refuseUnknownFlags(["--claude-root", "--codex-root", "--since"], { entry: import.meta.url, command: "node packages/agent-org/src/accounts/token-audit.ts" });
  const roots = rootsOf(process.argv);
  const since = flagValue(process.argv, "since");
  const turns = turnsOfRoots(roots);
  if (turns.length === 0) exitCannotRead(roots);
  const kept = since ? turns.filter((t) => t.day >= since) : turns;
  if (kept.length === 0) exitNoneSince(turns.length, since);
  process.stdout.write(`${reportOf(kept, roots, since)}\n`);
  process.exit(EXIT.REPORTED);
}

function rootsOf(argv: string[]): Roots {
  const home = process.env.HOME ?? "";
  return {
    claudeRoot: flagValue(argv, "claude-root") ?? join(home, ".claude", "projects"),
    codexRoot: flagValue(argv, "codex-root") ?? join(home, ".codex", "sessions"),
  };
}

function turnsOfRoots(roots: Roots): Turn[] {
  return [
    ...turnsUnder(roots.claudeRoot, (text) => claudeTurns(text)),
    ...turnsUnder(roots.codexRoot, (text) => codexTurns(text, "codex-reviewers")),
  ];
}

function turnsUnder(root: string, turnsOfText: TurnsOfText): Turn[] {
  return transcriptFiles(root).flatMap((file) => turnsIn(file, turnsOfText));
}

function turnsIn(file: string, turnsOfText: TurnsOfText): Turn[] {
  try {
    return turnsOfText(readFileSync(file, "utf8"));
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // unreadable: counted below
    return [];
  }
}

function exitCannotRead(roots: Roots) {
  process.stderr.write(`CANNOT ASK: no usage found under ${roots.claudeRoot} or ${roots.codexRoot}. `
    + "That is a failed read, NOT an org that spent nothing.\n");
  process.exit(EXIT.CANNOT_ASK);
}

function exitNoneSince(count: number, since: string | undefined) {
  process.stderr.write(`CANNOT ASK: ${count} turn(s) found but none on or after ${since}.\n`);
  process.exit(EXIT.CANNOT_ASK);
}

function reportOf(kept: Turn[], roots: Roots, since: string | undefined): string {
  const header = `# Token audit${since ? ` (from ${since})` : ""}`;
  const count = `${kept.length} turns across ${transcriptFiles(roots.claudeRoot).length} claude transcript(s) and `
    + `${transcriptFiles(roots.codexRoot).length} codex rollout(s).`;
  return [header, "", count, "", ...breakdownLines(kept), cacheRateLine(kept)].join("\n");
}

function breakdownLines(kept: Turn[]): string[] {
  return ["## By day", "", table(summarise(kept, (t) => t.day), "day"), "",
    "## By model", "", table(summarise(kept, (t) => t.model), "model"), "",
    "## By session", "", table(summarise(kept, (t) => t.session), "session"), ""];
}

function cacheRateLine(kept: Turn[]): string {
  const totalIn = kept.reduce((n, t) => n + t.fresh + t.cacheRead, 0);
  const cached = kept.reduce((n, t) => n + t.cacheRead, 0);
  return `Cache read rate: **${totalIn === 0 ? "n/a" : `${Math.round((cached / totalIn) * 100)}%`}** `
    + `of input tokens (${human(cached)} of ${human(totalIn)}). A low rate here means the tick's cadence `
    + "is not keeping prefixes warm, which is the property the whole design rests on.";
}

/**
 * `12345` -> `12.3k`. Exact under 1,000, because a turn count of 7 must not read as `0.0k`.
 * @param count the number to format
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export function human(count: number) {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${(count / 1000).toFixed(1)}k`;
  return `${(count / 1_000_000).toFixed(2)}M`;
}

/**
 * One markdown table. `label` names the first column so the caller says what it grouped by.
 * @param rows the totals of each key
 * @param label the name of the first column
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export function table(rows: Map<string, TurnTotals>, label: string) {
  const lines = [`| ${label} | turns | fresh in | cache read | cache write | output | thinking |`,
    "|---|---:|---:|---:|---:|---:|---:|"];
  const sorted = [...rows].toSorted((a, b) => (b[1].fresh + b[1].output) - (a[1].fresh + a[1].output));
  for (const [key, row] of sorted) {
    lines.push(`| ${key} | ${row.turns} | ${human(row.fresh)} | ${human(row.cacheRead)} | `
      + `${human(row.cacheWrite)} | ${human(row.output)} | ${human(row.thinking)} |`);
  }
  return lines.join("\n");
}

/**
 * Turns grouped by a key, with the totals that matter.
 *
 * `turns` IS REPORTED ALONGSIDE THE TOKENS because it is the number #912 is actually about. The row that
 * started this measured 672 model turns a day answering a question a script answers in one API call; a
 * token total alone cannot tell a cheap tick from an expensive one it never had to make.
 *
 * @param turns the turns to group
 * @param by the key a turn is grouped under
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export function summarise(turns: Turn[], by: TurnKey) {
  const rows: Map<string, TurnTotals> = new Map();
  for (const turn of turns) addTurnTo(rows, by(turn), turn);
  return rows;
}

function addTurnTo(rows: Map<string, TurnTotals>, key: string, turn: Turn) {
  const row = rows.get(key)
    ?? { turns: 0, fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 };
  row.turns += 1;
  row.fresh += turn.fresh;
  row.cacheRead += turn.cacheRead;
  row.cacheWrite += turn.cacheWrite;
  row.output += turn.output;
  row.thinking += turn.thinking;
  rows.set(key, row);
}

/**
 * Every `*.jsonl` under `root`, recursively. A missing root is [], not a crash.
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export function transcriptFiles(root: string) {
  const found: string[] = [];
  for (const entry of entriesOf(root)) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...transcriptFiles(path));
    else if (entry.name.endsWith(".jsonl")) found.push(path);
  }
  return found;
}

function entriesOf(root: string) {
  try {
    return readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
}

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
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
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
function codexTurn(record: any, session: string, seen: Set<string>): Turn | null {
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
function numberField(usage: any, key: string) {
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
    const turn = turnOf(record, seen);
    if (turn) turns.push(turn);
  }
  return turns;
}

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
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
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
function claudeTurn(record: any, session: string, seen: Set<string>): Turn | null {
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
// eslint-disable-next-line unicorn/no-exports-in-scripts -- this file is the token-audit command that runs by path, and the readers below are called by the trace, work-gate and tests from this same path
export function sessionOf(text: string) {
  const found = [/You are `([a-z0-9-]+)`/, /\[(?:order:\S+ )?session:([a-z0-9-]+)[ \]]/]
    .map((pattern) => pattern.exec(text))
    .filter((m) => m !== null)
    .toSorted((a, b) => a.index - b.index);
  return found.length > 0 ? found[0][1] : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
