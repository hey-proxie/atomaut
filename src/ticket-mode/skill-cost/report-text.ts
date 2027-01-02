/**
 * The report as the command prints it. PURE.
 */
import type { Report, Row, SkillRow, StopReport } from "./skill-cost.types.ts";
import { totalParts } from "./units.ts";
import { whole } from "./whole.ts";

const TOKEN_HEADS = ["read", "written", "re-read", "output"];
const PART_HEADS = ["instructions", "carried", "code", "own output", "helpers", "units"];
const BEFORE_NAMES = { none: "no change", change: "an edit", shell: "a shell command that may have edited" } as const;

export function reportText(report: Report): string {
  return [
    `Skill cost over ${report.sessions} ticket sessions: ${whole(report.totalUnits)} units. A unit is an input token; a cache write counts 1.25, a cache read 0.1, output 5.`,
    "## Per skill", skillTable(report.skills),
    "## Per ticket", ticketTable(report.tickets),
    "## Causes, largest first", causeLines(report.causes),
    "## Later reviews, by what came before them", laterTable(report.laterReviews),
    "## Stop hooks", stopLines(report.stops),
    ...unreadSection(report.unread),
  ].join("\n\n");
}

const skillTable = (rows: readonly SkillRow[]): string => table(["skill", "model", "sessions", "calls", ...TOKEN_HEADS, ...PART_HEADS],
  byUnits(rows).map((row) => [rowName(row), row.model, whole(row.sessions), whole(row.calls), ...figures(row)]));

/** A skill's row by its `name`: one that `isNested`, called inside `create-ticket`, says so, since its text is also in that row. */
export const rowName = ({ name, isNested }: Pick<SkillRow, "name" | "isNested">): string => (isNested ? `${name} (inside create-ticket)` : name);

const ticketTable = (rows: readonly Row[]): string => table(["ticket", "model", ...TOKEN_HEADS, ...PART_HEADS],
  byUnits(rows).map((row) => [row.name, row.model, ...figures(row)]));

/** A markdown table of `rows` under `heads`, so the figures paste into a pull request as they are. */
const table = (heads: readonly string[], rows: readonly string[][]): string =>
  [heads, heads.map(() => "--"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

/** The `rows`, the costliest first. */
const byUnits = <T extends Row>(rows: readonly T[]): T[] => rows.toSorted((a, b) => totalParts(b.spend.parts) - totalParts(a.spend.parts));

const figures = ({ spend: { tokens, parts } }: Row): string[] => [
  tokens.input, tokens.cacheWrite5m + tokens.cacheWrite1h, tokens.cacheRead, tokens.output,
  parts.instructions, parts.carried, parts.code, parts.output, parts.helpers, totalParts(parts),
].map((figure) => whole(figure));

/** One numbered line for each of the `causes`. */
const causeLines = (causes: Report["causes"]): string => causes.map(({ name, units, note }, at) => `${at + 1}. ${name}: ${whole(units)} units (${note})`).join("\n");

/** The `later` reviews by what came before them. */
const laterTable = (later: Report["laterReviews"]): string => table(["before", "calls", "units"],
  Object.entries(later).map(([kind, { count, units }]) => [BEFORE_NAMES[kind as keyof typeof BEFORE_NAMES], whole(count), whole(units)]));

function stopLines({ firings, silent, sentBack, hooks, addedSilent, addedSentBack }: StopReport): string {
  return [
    `${firings} firings: ${silent} said nothing, ${sentBack} sent the run back.`,
    ...hooks.map((hook) => `- ${hook.name}: ${hook.firings} timed runs, median ${whole(hook.medianMs)} ms, 95th percentile ${whole(hook.p95Ms)} ms`),
    "A run Claude Code records no time for is not among the timed ones: it records none for a run of the board's hook that sends the run back.",
    `Tokens the next turn gained beyond the last output and the new input's estimate: median ${whole(addedSilent.median)} after ${addedSilent.count} silent firings; median ${whole(addedSentBack.median)} after ${addedSentBack.count} sending-back firings.`,
  ].join("\n");
}

/** The section naming the files in `unread`, when there is one. */
const unreadSection = (unread: readonly string[]): string[] =>
  (unread.length === 0 ? [] : ["## Not read (not counted as 0)", unread.map((why) => `- ${why}`).join("\n")]);
