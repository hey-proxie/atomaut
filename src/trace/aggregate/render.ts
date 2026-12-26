/** Prints the aggregate report as the text the trace command shows: the definitions, each week's figures, the week-over-week comparison, each move, and the open and outside rows. */
import { DEFINITIONS } from "./definitions.ts";
import { COMPACTION_SUMMARY_ESTIMATE_USD } from "./repeats/repeat-classes.ts";
import { compareWeeks, type aggregate, type unmerged } from "./report.ts";
import type { dearestPhase } from "./phases.ts";
import type { WakeDifference } from "./wake-counts.types.ts";
import type { RepeatClass, Share, Split, Tally } from "./index.types.ts";
import type { CauseLineFigures, CutFigures, DollarsOptions, RenderFooter } from "./render.types.ts";
import { DEAREST, DIFFERENCES_LISTED, DOLLAR_DECIMALS, GITHUB_CLASSES, NOT_HELD, PERCENT, SHARE_DECIMALS, WEEK_MS } from "./constants.ts";
import { weekStart } from "./tallies.ts";

const day = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DD".length);
const hours = (ms: number) => `${(ms / (60 * 60 * 1000)).toFixed(1)}h`;
const dollars = (value: number | null, { floor = false }: DollarsOptions = {}) => (value === null ? "n/a" : `${floor ? ">= " : ""}$${value.toFixed(DOLLAR_DECIMALS)}`);
const percent = (value: number | null) => (value === null ? "n/a" : `${(value * PERCENT).toFixed(SHARE_DECIMALS)}%`);
const count = (value: number | null) => (value === null ? "n/a" : Math.round(value).toLocaleString("en-US"));

const MINUTE_MS = 60 * 1000;
/**
 * A gap between two deliveries: minutes under an hour (a nag every 22 minutes is not "0.4h"), hours above.
 * @param ms the time between the two deliveries, or `null` when there is none
 */
const gap = (ms: number | null) => (ms === null ? "n/a" : (ms < 60 * MINUTE_MS ? `${Math.round(ms / MINUTE_MS)} min` : hours(ms)));

/**
 * One part of a split as a table cell: how many repeats and what they cost.
 * @param share the repeats and dollars of one part of a split
 */
const shareCell = (share: Share) => `${share.count} ${typeof share.dollars === "number" ? dollars(share.dollars, { floor: share.floor }) : "n/a"}`;
const SPLIT_COLUMNS = [["afterChange", "after a change"], ["unchanged", "unchanged"], ["unexplained", "unexplained"]];
const SPLIT_WIDTH = 16;

/**
 * The three split cells of a row, in the header's order.
 * @param split the three parts of a cause's repeats
 */
const splitCells = (split: Split) => SPLIT_COLUMNS.map(([change]) => shareCell(split[(change as keyof Split)]).padStart(SPLIT_WIDTH)).join(" ");

const CUT_INDENT = " ".repeat(6);

const placedText = (entry: ReturnType<typeof aggregate>["weeks"][number]["moves"][number]) => (entry.placed === null ? "" : ` placed by paths: ${entry.placed.package} on the package, MIXED ${entry.placed.mixed} (on neither side), other ${entry.placed.other}, paths not read ${entry.placed.unread}.`);

export function renderAggregate(report: ReturnType<typeof aggregate>, footer: RenderFooter = {}) {
  const lines = ["TRACE --AGGREGATE (a reading at a moment: re-run it, do not quote it)", "", "DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), "",
    `reading taken ${new Date(report.now).toISOString()}; weeks from ${day(report.since)}; the store holds transcripts from ${report.held.from === null ? "an unknown time" : new Date(report.held.from).toISOString()} (${report.held.basis})`, ""];
  for (const week of report.weeks) lines.push(...weekLines(week), "");
  lines.push(...trendLines(report.weeks));
  for (const index of report.moves.keys()) lines.push("", ...moveLines(report, index));
  lines.push("", `OPEN ROWS, in no average (${report.openKnown ? report.open.length : "not asked"}); the ${DEAREST} dearest:`, ...report.open.slice(0, DEAREST).map(openLine),
    `ROWS MERGED BEFORE THESE WEEKS OR CLOSED WITH NO MERGE (OUTSIDE), in no average (${report.outside.length}); the ${DEAREST} dearest:`, ...report.outside.slice(0, DEAREST).map(openLine));
  return [...lines, ...(footer.ingestFooter ?? [])].join("\n");
}

function trendLines(weeks: ReturnType<typeof aggregate>["weeks"]) {
  const trend = compareWeeks(weeks);
  const lines = ["WEEK OVER WEEK (complete weeks only; a partial week is never compared):"];
  for (const step of trend) lines.push(`  ${day(step.from)} -> ${day(step.to)}: p50 dollars ${signed(step.p50Dollars)}, p90 ${signed(step.p90Dollars)}, overhead share ${signedShare(step.overheadShare)}, repeat waste ${signed(step.repeatDollars)}, cache-read share ${signedShare(step.cacheReadShare)}`);
  if (trend.length === 0) lines.push("  fewer than two complete weeks: nothing to compare yet");
  return lines;
}

/**
 * One move across the report's weeks, each week its own line and never pooled.
 * @param report the report `aggregate` returns
 * @param index which of the report's moves to print
 */
function moveLines(report: ReturnType<typeof aggregate>, index: number) {
  const move = report.moves[index];
  if (move.at === null) return [`BEFORE AND AFTER THE MOVE, ${move.name} (#${move.row}): ${NOT_HELD}: the closing time of the row was not read, so no week can be placed on a side`];
  const moveWeek = weekStart(move.at);
  const lines = [`BEFORE AND AFTER THE MOVE, ${move.name} (#${move.row}, closed ${new Date(move.at).toISOString()}; ${move.repo}, before it packages/${move.name}/ of the primary repository). Each week is its own population; the week of the move is on neither side:`];
  for (const week of report.weeks) lines.push(...moveWeekLines(week, index));
  const whole = report.weeks.some((week) => week.start > moveWeek && week.partial === null);
  lines.push(whole ? "  AFTER: the whole weeks above are the reading" : `  AFTER: ${NOT_HELD}: no whole week has passed since the move (the first is the week of ${day(moveWeek + WEEK_MS)}, which ends ${day(moveWeek + 2 * WEEK_MS)})`);
  return lines;
}

function moveWeekLines(week: ReturnType<typeof aggregate>["weeks"][number], index: number): string[] {
  const entry = week.moves[index];
  const flag = week.partial === null ? "" : "  PARTIAL, not compared";
  if (entry.side === "move-week") return [`  ${day(week.start)}  MOVE WEEK: on neither side${flag}`];
  if (entry.cut === null) return [`  ${day(week.start)}  ${NOT_HELD}`];
  return [`  ${day(week.start)}  ${entry.side.toUpperCase()}${flag}${placedText(entry)}`, ...(entry.cut.rows === 0 ? [`${CUT_INDENT}no merged row on this side this week: no figure`] : cutLines(entry.cut))];
}

function cutLines(cut: CutFigures) {
  const rowsLine = `rows ${cut.rows} (no turn in the store: ${cut.noTurns}; dollars a floor: ${cut.floors})  dollars p50 ${dollars(cut.dollars.p50)}  p90 ${dollars(cut.dollars.p90)} (n=${cut.dollars.n})  tokens p50 ${count(cut.tokens.p50)}  p90 ${count(cut.tokens.p90)} (n=${cut.tokens.n})`;
  return [`${CUT_INDENT}${rowsLine}`, `${CUT_INDENT}${firstTurnText(cut)}`, `${CUT_INDENT}${toolReadText(cut)}`];
}

function firstTurnText(cut: CutFigures) {
  const { firstTurn } = cut;
  if (firstTurn.n === 0) return `FIRST-TURN SIZE: ${NOT_HELD} (no first turn of a worker or reviewer session of these rows is in the store)`;
  return `FIRST-TURN SIZE: p50 ${count(firstTurn.p50)}  p90 ${count(firstTurn.p90)} tokens  (n=${firstTurn.n} first turns)`;
}

function toolReadText(cut: CutFigures) {
  const read = cut.toolRead;
  if (read.rows === 0) return `TOOL-READ TOKENS: ${NOT_HELD} (${read.notHeldRows} of these rows' turns were stored before the reader; they are read again when their transcripts are)`;
  const floor = read.floorRows > 0 ? ">= " : "";
  const parts = `Read ${count(read.byTool.Read)}, Grep ${count(read.byTool.Grep)}, Glob ${count(read.byTool.Glob)}, mixed ${count(read.mixed)}`;
  const why = read.floorRows > 0 ? `; a FLOOR: ${read.floorRows} rows have a turn stored before the reader or not derivable (${read.notDerivableTurns} turns not derivable; ${read.notHeldRows} rows have no turn with the figure)` : "";
  return `TOOL-READ TOKENS: ${floor}${count(read.total)} = ${floor}${percent(read.share)} of the tokens of the turns of ${read.rows} rows that have it (${parts}); per row p50 ${count(read.perRow.p50)}  p90 ${count(read.perRow.p90)}${why}`;
}

function weekLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const head = `WEEK ${day(week.start)} .. ${day(week.end)}  ${week.partial === null ? "complete" : `PARTIAL, not compared: ${week.partial}`}`;
  return [
    head, ...perRowLines(week), ...spendLines(week), ...trackerLines(week), ...unmeasuredLines(week),
    ...byRepositoryLines(week), ...phaseLines(week), ...dearestLines(week), ...wakeLines(week),
  ];
}

function perRowLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { perRow } = week;
  return [`  merged rows: ${perRow.rows} (no turn in the store: ${perRow.noTurns}; turns but no priced one: ${perRow.noPrice}; dollars a floor: ${perRow.floors})`,
    `  per merged row  dollars   p50 ${dollars(perRow.dollars.p50)}  p90 ${dollars(perRow.dollars.p90)}  (n=${perRow.dollars.n})`,
    `                  tokens    p50 ${count(perRow.tokens.p50)}  p90 ${count(perRow.tokens.p90)}  (n=${perRow.tokens.n})`,
    `                  wall-clock p50 ${perRow.wallClock.p50 === null ? "n/a" : hours(perRow.wallClock.p50)}  p90 ${perRow.wallClock.p90 === null ? "n/a" : hours(perRow.wallClock.p90)}  (n=${perRow.wallClock.n}; no claim record: ${perRow.noClaim})`];
}

function spendLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { spend } = week;
  return [`  the week's spend by turn time: ${dollars(spend.dollars, { floor: spend.unpriced > 0 })} over ${spend.turns - spend.unpriced} priced turns; ${spend.unpriced} turns have a model with no price and are NOT in it (${percent(spend.turns > 0 ? spend.unpriced / spend.turns : null)}), ${count(spend.tokens)} tokens`,
    `    models with no price, by turns: ${spend.unpricedModels.map(([model, turns]) => `${model} ${turns}`).join(", ") || "none"}`,
    `    CODEX turns priced (OpenAI's list rate, sourced in store.ts; INSIDE the dollars above, Claude = the rest): ${spend.pricedCodex.turns} turns, ${count(spend.pricedCodex.tokens)} tokens, ${dollars(spend.pricedCodex.dollars)}`,
    `    CODEX turns not priced (no rate sourced; in no dollar figure above): ${spend.unpricedCodex.turns} turns, ${count(spend.unpricedCodex.tokens)} tokens`,
    `  overhead (no row): ${dollars(spend.overhead.dollars, { floor: spend.overhead.unpriced > 0 })} = ${percent(spend.overhead.share.dollars)} of the priced dollars (${spend.overhead.unpriced} of its ${spend.overhead.turns} turns unpriced), ${count(spend.overhead.tokens)} tokens = ${percent(spend.overhead.share.tokens)} of tokens`,
    ...spend.overhead.bySession.map((own) => `    ${own.session.padEnd(24)} ${String(own.turns).padStart(5)} turns  ${dollars(own.dollars, { floor: own.unpriced > 0 })}  ${count(own.tokens)} tokens  (${own.unpriced} unpriced; on a row: ${own.onRows.turns} turns ${dollars(own.onRows.dollars, { floor: own.onRows.unpriced > 0 })})`)];
}

function unmeasuredLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { spend } = week;
  return [`  UNMEASURED (not overhead): ${spend.unmeasured.turns} turns, ${dollars(spend.unmeasured.dollars)}; transcripts the ingest could not read: ${spend.unmeasured.unreadableTranscripts.length}${spend.unmeasured.unreadableTranscripts.map((file) => `\n    ${file}`).join("")}`,
    `  UNPLACED (a pull request closing no merged row): ${spend.unplaced.turns} turns, ${dollars(spend.unplaced.dollars)}`,
    `  cache-read share of input: ${percent(spend.cacheRead.share)} (${count(spend.cacheRead.cacheRead)} of ${count(spend.cacheRead.inputSide)} input-side tokens)`,
    `  REPEAT WASTE ${dollars(week.repeats.total.dollars, { floor: week.repeats.total.floor })} (${count(week.repeats.total.tokens)} tokens), by class:`, ...week.repeats.classes.flatMap((entry) => [classLine(entry, week.githubUnread), ...causeLines(entry)])];
}

/**
 * The week's turns by the tracker of their row. The identity is printed, not left for the reader to add up: product + org + unclassified + UNMEASURED + UNPLACED + overhead is every
 * turn of the week, and the standing seats are INSIDE overhead (their own line, not a term of the sum).
 * @param week the week's figures
 */
function trackerLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  const { spend, mergedBy } = week;
  const line = (name: string, tally: Tally, mergedRows: number) => `    ${name.padEnd(14)} ${String(mergedRows).padStart(5)} merged rows  ${String(tally.turns).padStart(5)} turns  ${dollars(tally.dollars, { floor: tally.unpriced > 0 })}, ${count(tally.tokens)} tokens`;
  const standing = spend.overhead.standingSeats;
  return [
    "  by tracker (a merged row's Region; a turn whose rows are of both trackers, or whose row's Region is not read, is UNCLASSIFIED):",
    line("product", spend.byTracker.product, mergedBy.product), line("org", spend.byTracker.org, mergedBy.org), line("unclassified", spend.byTracker.unclassified, mergedBy.unclassified),
    `    standing seats, not attributed: ${standing.turns} turns, ${dollars(standing.dollars, { floor: standing.unpriced > 0 })}, ${count(standing.tokens)} tokens (no-row turns of a standing lead, inside overhead; split by no ratio)`,
    `    every turn of the week = product + org + unclassified + UNMEASURED + UNPLACED + overhead (${spend.turns} turns)`,
  ];
}

function byRepositoryLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  if (week.byRepo.length === 0) return ["  BY REPOSITORY: no merged row this week, so no figure"];
  return ["  BY REPOSITORY (the repository of each row's last merged pull request):", ...week.byRepo.flatMap((cut) => [`    ${cut.repo}`, ...cutLines(cut)])];
}

function wakeLines(week: ReturnType<typeof aggregate>["weeks"][number]) {
  if (week.wakes === null) return ["  wakes: wakes-per-row was not run for this week, so the counts are not compared"];
  return [`  wakes against wakes-per-row: ${week.wakes.agree} of ${week.wakes.rows} rows agree`,
    ...groupByReason(week.wakes.differ)];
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

/**
 * The line of one repeat class in the week's report.
 * @param entry the repeat class to print
 * @param githubUnread the merged rows of the week whose GitHub events were not read
 */
function classLine(entry: RepeatClass, githubUnread: number) {
  const unpriced = entry.unpriced ? ` (${entry.unpriced} turns unpriced)` : "";
  const money = typeof entry.dollars === "number" ? `${dollars(entry.dollars, { floor: entry.floor })}, ${count(entry.tokens)} tokens${unpriced}` : `dollars: ${entry.dollars}${unpriced}, ${count(entry.tokens)} tokens`;
  const fromGithub = githubUnread > 0 && GITHUB_CLASSES.has(entry.id) ? `  [FLOOR: GitHub unread for ${githubUnread} rows of this week]` : "";
  const unmeasured = entry.unmeasured ? `; ${entry.unmeasured} summary calls UNMEASURED (no usage record, not in the dollars; ESTIMATED ~${dollars(entry.unmeasured * COMPACTION_SUMMARY_ESTIMATE_USD)} at $${COMPACTION_SUMMARY_ESTIMATE_USD} each, not a reading)` : "";
  return `    ${entry.label.padEnd(48)} ${String(entry.count).padStart(5)}  ${money}${entry.ms === undefined ? "" : `, ${hours(entry.ms)} of runner time`}${unmeasured}${fromGithub}`;
}

/**
 * The re-delivered class's table by gate cause, under its line, with each cause's repeats split into after a change / unchanged / unexplained and a closing row for the class; no repeats, no table.
 * @param entry the repeat class, with its causes
 */
function causeLines(entry: RepeatClass) {
  if (!entry.causes || entry.causes.length === 0) return [];
  const rows = entry.causes.map((own) => causeRow(own.deferred ? `${own.cause} @deferred` : own.cause, own, gap(own.medianGapMs)));
  const heads = SPLIT_COLUMNS.map(([, label]) => label.padStart(SPLIT_WIDTH)).join(" ");
  return [`      ${"by gate cause".padEnd(40)} ${"repeats".padStart(5)} ${"distinct keys".padStart(13)}  ${"median gap".padStart(9)}  ${heads}  dollars`, ...rows,
    ...(entry.split ? [causeRow("all causes", entry, "")] : [])];
}

/**
 * One line of a cause table: the figures of a cause, or of the class's total, with its split and dollars read from them.
 * @param name the label the line is shown under
 * @param own the figures the line prints: a cause's, or the class's
 * @param median the median-gap cell: a cause's own gap, or blank for the class's total, which has none
 */
function causeRow(name: string, own: CauseLineFigures, median: string) {
  const money = typeof own.dollars === "number" ? dollars(own.dollars, { floor: own.floor }) : `dollars: ${own.dollars}`;
  const keys = own.keys === undefined ? "" : String(own.keys);
  return `      ${name.padEnd(40)} ${String(own.count).padStart(5)} ${keys.padStart(13)}  ${median.padStart(9)}  ${splitCells((own.split as Split)).trimEnd()}  ${money}${own.unpriced ? ` (${own.unpriced} turns unpriced)` : ""}`;
}

const signed = (value: number | null) => (value === null ? "n/a" : `${value < 0 ? "-" : "+"}$${Math.abs(value).toFixed(DOLLAR_DECIMALS)}`);
const signedShare = (value: number | null) => (value === null ? "n/a" : `${value < 0 ? "-" : "+"}${Math.abs(value * PERCENT).toFixed(SHARE_DECIMALS)} points`);
const openLine = (row: ReturnType<typeof unmerged>["open"][number]) => `  #${row.row}`.padEnd(10) + `${dollars(row.dollars, { floor: row.floor })}  ${count(row.tokens)} tokens  ${row.turns} turns  (${row.status})`;

/**
 * One line per reason, with the rows it explains and, for a row whose two counts are both known, what they were: a reason is stated once, however many rows share it.
 * @param differ the rows whose wake counts differ, with their reasons
 */
function groupByReason(differ: WakeDifference[]) {
  const groups: Map<string, WakeDifference[]> = new Map();
  for (const entry of differ) {
    const reason = entry.reason.replace(/\d+ wakes and wakes-per-row \d+$/, "N wakes and wakes-per-row M");
    groups.set(reason, [...(groups.get(reason) ?? []), entry]);
  }
  return [...groups].toSorted(([, a], [, b]) => b.length - a.length).map(([reason, entries]) => {
    const shown = entries.slice(0, DIFFERENCES_LISTED).map((entry) => `#${entry.row} (${entry.store} v ${entry.wakesPerRow ?? "n/a"})`).join(", ");
    return `    ${entries.length} rows -- ${reason}: ${shown}${entries.length > DIFFERENCES_LISTED ? `, and ${entries.length - DIFFERENCES_LISTED} more` : ""}`;
  });
}
