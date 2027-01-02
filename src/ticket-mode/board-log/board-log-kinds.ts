// @ts-check
import type { KindRule, LogUnit } from "./board-log-kinds.types.ts";
/**
 * Imports no code, on purpose: `atomaut mcp` reads the kinds without loading the log reader.
 */

/** The kinds `board_log` filters by. */
export const LOG_KINDS = ["fill", "watchdog", "reviewer", "start", "error", "operator", "triage"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

/** Whether `word` is one of {@link LOG_KINDS}. PURE. */
export const isLogKind = (word: unknown): word is LogKind => typeof word === "string" && (LOG_KINDS as readonly string[]).includes(word);

/**
 * The rule of each kind, over the line's unit and its text with the unit's own prefix taken off. The rules read the words these files write: `fill: ` and `start: ` lines from pool-start.ts (`saidWhyIdle`, `openRun`), `was started again in` from pool-reseat.ts, and the reviewer lines, which have no prefix, from pool-reviewers.ts, pool-standoff.ts and pool-equal-patch.ts. A systemd line that a failed unit writes is an error too.
 */
const RULES: Readonly<Record<LogKind, KindRule>> = {
  fill: (_unit, text) => text.startsWith("fill: "),
  watchdog: (unit, text) => unit === "watchdog" || /^(?:ERROR )?watchdog: /.test(text),
  reviewer: (_unit, text) => /\b(?:reviewer|re-review|review|verdict)\b/i.test(text),
  start: (_unit, text) => text.startsWith("start: ") || text.includes("was started again in"),
  operator: (_unit, text) => text.startsWith("operator: "),
  triage: (_unit, text) => text.startsWith("triage: "),
  error: (_unit, text) => /^ERROR\b/.test(text) || /\b(?:failed|could not)\b/i.test(text) || /Main process exited, code=/.test(text),
};

/**
 * Every kind `text`, a line of `unit`'s log, is, in {@link LOG_KINDS}'s order; none when no rule names it. A line of the operator run or of triage is that kind alone: its words are a model's and a tool's, not the board's own reviewer or error state. PURE.
 * The board's log calls carry no kind, so a kind is read from the fixed prefixes and, for the reviewer and error lines, from their words.
 */
export function kindsOf(unit: LogUnit, text: string): LogKind[] {
  const own = (["operator", "triage"] as const).find((kind) => RULES[kind](unit, text));
  if (own !== undefined) return [own];
  return LOG_KINDS.filter((kind) => RULES[kind](unit, text));
}
