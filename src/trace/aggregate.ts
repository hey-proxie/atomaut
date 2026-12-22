// a11ign/a11ign#3513 (slice 6 of #3494): THE TOKEN-EFFICIENCY TRACKER -- `trace --aggregate`. Dollars, tokens and wall-clock per merged row, the overhead of the standing
// leads, the repeat waste by class and the cache-read share, PER WEEK, so a fix shows a before and an after.
//
// A PURE FUNCTION over what the store holds: it opens no file and calls no `gh`. `trace.ts` reads the store, the merged pull requests and wakes-per-row's reading for each
// week and hands them in, so the test runs on fixtures. It reads wakes-per-row's WAKE COUNTS by import (`mergedRows`, `reviewerTarget`, `rowsClosedBy`, and the `measure`
// result it is handed) and does not count a second time beside them: where its own count of the same rows differs, the report says why (`compareWakes`).
//
// A FIGURE WITHOUT ITS DEFINITION IS THE DEFECT THIS SLICE EXISTS TO REMOVE, so `DEFINITIONS` is printed once at the top of every report. Three rules decide most numbers:
//   NEVER ZERO FOR UNKNOWN. A turn with no price makes its row's dollars a FLOOR (marked); a class with no derivation prints `not derivable`; a source the store does not hold
//   prints `not held`. A row with no turn in the store has no figure and is counted apart.
//   NEVER MIXED. A week is its own population: nothing is pooled across weeks, and a week the store holds only part of is marked PARTIAL and left out of the comparison.
//   NEVER AVERAGED OPEN. A row with no merge is listed apart and is in no percentile.
import {
  COMPACTION_SUMMARY_ESTIMATE_USD, DEAREST, DEFINITIONS, DOLLAR_DECIMALS, GITHUB_CLASSES,
  PERCENT, SHARE_DECIMALS, percent, unmerged,
} from "./aggregate-m1.ts";
import type { RepeatClass, Share, Split } from "./aggregate-m1.ts";
import { aggregate, byRepoLines, compareWeeks, count, day, dearestPhase, dollars, moveLines, trackerLines, wakeLines } from "./aggregate-m2.ts";

// Where an event belongs: the rows it names, by any route the store keeps

// The week's spend

// Per merged row

// Where a row's time and dollars went, by phase (#3511)

// Repeat waste

// Wake counts, against wakes-per-row's

// By repository, before and after a move, the first turn and the tokens read through tools (#3967)

// The report

// Text

const hours = (ms: number) => `${(ms / (60 * 60 * 1000)).toFixed(1)}h`;

const MINUTE_MS = 60 * 1000;
/** A gap between two deliveries: minutes under an hour (a nag every 22 minutes is not "0.4h"), hours above. */
const gap = (ms: number | null) => (ms === null ? "n/a" : ms < 60 * MINUTE_MS ? `${Math.round(ms / MINUTE_MS)} min` : hours(ms));

/** One part of a split as a table cell: how many repeats and what they cost. */
const shareCell = (share: Share) => `${share.count} ${typeof share.dollars === "number" ? dollars(share.dollars, { floor: share.floor }) : "n/a"}`;
const SPLIT_COLUMNS = [["afterChange", "after a change"], ["unchanged", "unchanged"], ["unexplained", "unexplained"]];
const SPLIT_WIDTH = 16;

/** The three split cells of a row, in the header's order. */
const splitCells = (split: Split) => SPLIT_COLUMNS.map(([change]) => shareCell(split[(change as keyof Split)]).padStart(SPLIT_WIDTH)).join(" ");

export function renderAggregate(report: ReturnType<typeof aggregate>, footer: { ingestFooter?: string[]; } = {}) {
  const lines = ["TRACE --AGGREGATE (a reading at a moment: re-run it, do not quote it)", "", "DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), "",
    `reading taken ${new Date(report.now).toISOString()}; weeks from ${day(report.since)}; the store holds transcripts from ${report.held.from === null ? "an unknown time" : new Date(report.held.from).toISOString()} (${report.held.basis})`, ""];
  for (const week of report.weeks) lines.push(...weekLines(week), "");
  const trend = compareWeeks(report.weeks);
  lines.push("WEEK OVER WEEK (complete weeks only; a partial week is never compared):");
  for (const step of trend) lines.push(`  ${day(step.from)} -> ${day(step.to)}: p50 dollars ${signed(step.p50Dollars)}, p90 ${signed(step.p90Dollars)}, overhead share ${signedShare(step.overheadShare)}, repeat waste ${signed(step.repeatDollars)}, cache-read share ${signedShare(step.cacheReadShare)}`);
  if (trend.length === 0) lines.push("  fewer than two complete weeks: nothing to compare yet");
  for (const index of report.moves.keys()) lines.push("", ...moveLines(report, index));
  lines.push("", `OPEN ROWS, in no average (${report.openKnown ? report.open.length : "not asked"}); the ${DEAREST} dearest:`, ...report.open.slice(0, DEAREST).map(openLine),
    `ROWS MERGED BEFORE THESE WEEKS OR CLOSED WITH NO MERGE (OUTSIDE), in no average (${report.outside.length}); the ${DEAREST} dearest:`, ...report.outside.slice(0, DEAREST).map(openLine));
  return [...lines, ...(footer.ingestFooter ?? [])].join("\n");
}

function weekLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { perRow, spend } = week;
  const head = `WEEK ${day(week.start)} .. ${day(week.end)}  ${week.partial === null ? "complete" : `PARTIAL, not compared: ${week.partial}`}`;
  const lines = [head, `  merged rows: ${perRow.rows} (no turn in the store: ${perRow.noTurns}; turns but no priced one: ${perRow.noPrice}; dollars a floor: ${perRow.floors})`];
  lines.push(`  per merged row  dollars   p50 ${dollars(perRow.dollars.p50)}  p90 ${dollars(perRow.dollars.p90)}  (n=${perRow.dollars.n})`,
    `                  tokens    p50 ${count(perRow.tokens.p50)}  p90 ${count(perRow.tokens.p90)}  (n=${perRow.tokens.n})`,
    `                  wall-clock p50 ${perRow.wallClock.p50 === null ? "n/a" : hours(perRow.wallClock.p50)}  p90 ${perRow.wallClock.p90 === null ? "n/a" : hours(perRow.wallClock.p90)}  (n=${perRow.wallClock.n}; no claim record: ${perRow.noClaim})`);
  lines.push(`  the week's spend by turn time: ${dollars(spend.dollars, { floor: spend.unpriced > 0 })} over ${spend.turns - spend.unpriced} priced turns; ${spend.unpriced} turns have a model with no price and are NOT in it (${percent(spend.turns > 0 ? spend.unpriced / spend.turns : null)}), ${count(spend.tokens)} tokens`,
    `    models with no price, by turns: ${spend.unpricedModels.map(([model, turns]) => `${model} ${turns}`).join(", ") || "none"}`,
    `    CODEX turns priced (OpenAI's list rate, sourced in store.ts; INSIDE the dollars above, Claude = the rest): ${spend.pricedCodex.turns} turns, ${count(spend.pricedCodex.tokens)} tokens, ${dollars(spend.pricedCodex.dollars)}`,
    `    CODEX turns not priced (no rate sourced; in no dollar figure above): ${spend.unpricedCodex.turns} turns, ${count(spend.unpricedCodex.tokens)} tokens`,
    `  overhead (no row): ${dollars(spend.overhead.dollars, { floor: spend.overhead.unpriced > 0 })} = ${percent(spend.overhead.share.dollars)} of the priced dollars (${spend.overhead.unpriced} of its ${spend.overhead.turns} turns unpriced), ${count(spend.overhead.tokens)} tokens = ${percent(spend.overhead.share.tokens)} of tokens`);
  for (const own of spend.overhead.bySession) lines.push(`    ${own.session.padEnd(24)} ${String(own.turns).padStart(5)} turns  ${dollars(own.dollars, { floor: own.unpriced > 0 })}  ${count(own.tokens)} tokens  (${own.unpriced} unpriced; on a row: ${own.onRows.turns} turns ${dollars(own.onRows.dollars, { floor: own.onRows.unpriced > 0 })})`);
  lines.push(...trackerLines(week));
  lines.push(`  UNMEASURED (not overhead): ${spend.unmeasured.turns} turns, ${dollars(spend.unmeasured.dollars)}; transcripts the ingest could not read: ${spend.unmeasured.unreadableTranscripts.length}${spend.unmeasured.unreadableTranscripts.map((file) => `\n    ${file}`).join("")}`,
    `  UNPLACED (a pull request closing no merged row): ${spend.unplaced.turns} turns, ${dollars(spend.unplaced.dollars)}`,
    `  cache-read share of input: ${percent(spend.cacheRead.share)} (${count(spend.cacheRead.cacheRead)} of ${count(spend.cacheRead.inputSide)} input-side tokens)`,
    `  REPEAT WASTE ${dollars(week.repeats.total.dollars, { floor: week.repeats.total.floor })} (${count(week.repeats.total.tokens)} tokens), by class:`, ...week.repeats.classes.flatMap((entry) => [classLine(entry, week.githubUnread), ...causeLines(entry)]));
  return [...lines, ...byRepoLines(week), ...phaseLines(week), ...dearestLines(week), ...wakeLines(week)];
}

function phaseLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { phases } = week;
  if (phases.rows === 0) return [`  PHASE SHARE: none of the ${phases.noRecord} merged rows has a phase record in the store (their GitHub events are not read), so no share is given`];
  return [`  PHASE SHARE over ${phases.rows} merged rows (${phases.noRecord} with no phase record are in no share): ${hours(phases.wallClockMs)} of wall-clock, ${dollars(phases.dollars, { floor: phases.unpriced > 0 })} in the turns of their waterfalls`,
    ...phases.shares.map((share) => `    ${share.phase.padEnd(8)} ${percent(share.wallShare).padStart(6)} of wall-clock (${hours(share.exclusiveMs)} to itself)  ${percent(share.dollarShare).padStart(6)} of dollars (${dollars(share.dollars, { floor: share.unpriced > 0 })})`)];
}

function dearestLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  if (week.dearest.length === 0) return [`  the ${DEAREST} dearest merged rows: none, because no merged row has a priced turn`];
  return [`  the ${DEAREST} dearest merged rows:`, ...week.dearest.flatMap((row) => [`    #${row.row}`.padEnd(10) + `${dollars(row.dollars, { floor: row.floor })}  ${count(row.tokens)} tokens  ${row.turns} turns${row.floor ? `  (FLOOR: ${row.unpriced} unpriced turns)` : ""}`,
    `      ${dearestPhaseText(row.phase)}`])];
}

function dearestPhaseText(phase: ReturnType<typeof dearestPhase>) {
  if (phase.costliest === null && phase.longest === null) return "phases: none (no phase record of this row in the store)";
  const cost = phase.costliest ? `${phase.costliest.phase} ${dollars(phase.costliest.dollars, { floor: phase.costliest.floor })} (${percent(phase.costliest.share)} of its turns' dollars)` : "no priced turn";
  return `dearest phase: ${cost}; most wall-clock to itself: ${phase.longest ? `${phase.longest.phase} ${hours(phase.longest.ms)} (${percent(phase.longest.share)})` : "n/a"}`;
}

/** `githubUnread` is the merged rows of the week whose GitHub events were not read. */
function classLine(entry: RepeatClass, githubUnread: number) {
  const unpriced = entry.unpriced ? ` (${entry.unpriced} turns unpriced)` : "";
  const money = typeof entry.dollars === "number" ? `${dollars(entry.dollars, { floor: entry.floor })}, ${count(entry.tokens)} tokens${unpriced}` : `dollars: ${entry.dollars}${unpriced}, ${count(entry.tokens)} tokens`;
  const fromGithub = githubUnread > 0 && GITHUB_CLASSES.has(entry.id) ? `  [FLOOR: GitHub unread for ${githubUnread} rows of this week]` : "";
  const unmeasured = entry.unmeasured ? `; ${entry.unmeasured} summary calls UNMEASURED (no usage record, not in the dollars; ESTIMATED ~${dollars(entry.unmeasured * COMPACTION_SUMMARY_ESTIMATE_USD)} at $${COMPACTION_SUMMARY_ESTIMATE_USD} each, not a reading)` : "";
  return `    ${entry.label.padEnd(48)} ${String(entry.count).padStart(5)}  ${money}${entry.ms === undefined ? "" : `, ${hours(entry.ms)} of runner time`}${unmeasured}${fromGithub}`;
}

/** The re-delivered class's table by gate cause, under its line, with each cause's repeats split into after a change / unchanged / unexplained and a closing row for the class; no repeats, no table. */
function causeLines(entry: RepeatClass) {
  if (!entry.causes || entry.causes.length === 0) return [];
  const row = (name: string, own: { count: number; dollars: number | string; floor: boolean; unpriced?: number; keys?: number; medianGapMs?: number | null; }, split: Split | undefined) => {
    const money = typeof own.dollars === "number" ? dollars(own.dollars, { floor: own.floor }) : `dollars: ${own.dollars}`;
    const keys = own.keys === undefined ? "" : String(own.keys);
    const median = own.medianGapMs === undefined ? "" : gap(own.medianGapMs);
    return `      ${name.padEnd(40)} ${String(own.count).padStart(5)} ${keys.padStart(13)}  ${median.padStart(9)}  ${splitCells((split as Split)).trimEnd()}  ${money}${own.unpriced ? ` (${own.unpriced} turns unpriced)` : ""}`;
  };
  const rows = entry.causes.map((own) => row(own.deferred ? `${own.cause} @deferred` : own.cause, own, own.split));
  const heads = SPLIT_COLUMNS.map(([, label]) => label.padStart(SPLIT_WIDTH)).join(" ");
  return [`      ${"by gate cause".padEnd(40)} ${"repeats".padStart(5)} ${"distinct keys".padStart(13)}  ${"median gap".padStart(9)}  ${heads}  dollars`, ...rows,
    ...(entry.split ? [row("all causes", entry, entry.split)] : [])];
}

const signed = (value: number | null) => (value === null ? "n/a" : `${value < 0 ? "-" : "+"}$${Math.abs(value).toFixed(DOLLAR_DECIMALS)}`);
const signedShare = (value: number | null) => (value === null ? "n/a" : `${value < 0 ? "-" : "+"}${Math.abs(value * PERCENT).toFixed(SHARE_DECIMALS)} points`);
const openLine = (row: ReturnType<typeof unmerged>["open"][number]) => `  #${row.row}`.padEnd(10) + `${dollars(row.dollars, { floor: row.floor })}  ${count(row.tokens)} tokens  ${row.turns} turns  (${row.status})`;

