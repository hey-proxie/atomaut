/**
 * The queue-flow section of the report: the three readings of the open rows, the claim latency and the per-day counts, as the report words them. It reads nothing; the figures come from `queue-flow-readings.ts`.
 */
import { MEDIAN, MINUTE_MS } from "../board/board-data.ts";
import { READY_LABEL, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { AGING_DAYS, FLOW_DAYS, YOUNG_DAYS, londonDay, type flowReadings } from "./queue-flow-readings.ts";

type Latency = ReturnType<typeof flowReadings>["latency"];
type DayCount = { day: string; filed: number; closed: number };

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

const AGES_FLOOR_NOTE = "**The listing is at its cap, so an open row older than its oldest row is missed: every count here, "
  + `and the over-${AGING_DAYS}-days column most of all, is a FLOOR.**`;

const LATENCY_FLOOR_NOTE = "**The row listing is at its cap, so a claim on a row older than the listing is also missed: the "
  + "counts are floors.**";

/**
 * The report picks no number itself: nobody has evidence for one, and a cap chosen before the readings exist is an invented figure.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flow(factSet: any, lines: string[]) {
  lines.push("");
  lines.push("## Queue flow");
  lines.push("**This report sets no threshold and proposes no ceiling.** It prints three readings so a ceiling on "
    + "open rows, if one is ever ruled, is ruled by `ceo` from two weeks of them and not from a feeling.");
  lines.push("");
  flowPerDay(factSet, lines);
  flowLatency(factSet, lines);
  flowAges(factSet, lines);
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowAges(factSet: any, lines: string[]) {
  const { ages, now } = factSet.flow;
  lines.push(`### Age of open rows — from \`createdAt\` to ${new Date(now).toISOString()}`);
  lines.push("Meta rows excluded, as in the Queue section, so the three groups sum to its **Open** count.");
  if (factSet.flow.capped) lines.push(AGES_FLOOR_NOTE);
  lines.push("");
  lines.push(`| group | under ${YOUNG_DAYS} days | ${YOUNG_DAYS} to ${AGING_DAYS} days | over ${AGING_DAYS} days |`);
  lines.push("|---|---|---|---|");
  for (const [name, a] of Object.entries(ages) as [string, any][]) lines.push(`| ${name} | ${a.young} | ${a.aging} | ${a.old} |`);
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowLatency(factSet: any, lines: string[]) {
  const { latency, capped } = factSet.flow;
  lines.push(`### Ready-to-claim latency — claims that began in the last ${FLOW_DAYS} days`);
  lines.push(latencyStatement(latency));
  if (capped && latency.status === "read") lines.push(LATENCY_FLOOR_NOTE);
  lines.push("");
}

function latencyStatement(latency: Latency): string {
  if (latency.status === "unread") {
    return `**Not read: ${latency.reason}.** Reported as unread rather than as no claims: "could not ask" `
      + "and \"nobody claimed\" are different answers.";
  }
  if (latency.waitsMs.length === 0) return noWaitsStatement(latency.unmeasurable);
  return measuredLatency(latency.waitsMs, latency.unmeasurable);
}

function noWaitsStatement(unmeasurable: number): string {
  return unmeasurable === 0
    ? "**No claims in the window**, so there is no latency to report — not a latency of zero."
    : `**No claim in the window could be timed** (${unmeasurable} began, none with a \`${READY_LABEL}\` event `
      + "before it), so there is no latency to report — not a latency of zero.";
}

function measuredLatency(waitsMs: number[], unmeasurable: number): string {
  const sorted = [...waitsMs].sort((a, b) => a - b);
  const median = nearestRank(sorted, MEDIAN);
  return `**${sorted.length}** claim${sorted.length === 1 ? "" : "s"}: median **${duration(median)}**, `
    + `worst **${duration(sorted[sorted.length - 1])}**. Read from the repository's whole label-event log `
    + `(paginated, not a sample): the time from a row's latest \`${READY_LABEL}\` label to the \`${SESSION_PREFIX}\` label that `
    + `claimed it. ${unmeasurable} claim${unmeasurable === 1 ? "" : "s"} in the window `
    + `had no \`${READY_LABEL}\` event before them or no recorded start, and are left out of these figures, not counted as zero.`;
}

/**
 * @param sortedAscending the values, smallest first
 * @param fraction the rank wanted, from 0 to 1
 */
function nearestRank(sortedAscending: number[], fraction: number) {
  const index = Math.min(sortedAscending.length - 1, Math.max(0, Math.ceil(fraction * sortedAscending.length) - 1));
  return sortedAscending[index];
}

function duration(ms: number) {
  const minutes = ms / MINUTE_MS;
  if (minutes < MINUTES_PER_HOUR) return `${Math.round(minutes)} min`;
  const hours = minutes / MINUTES_PER_HOUR;
  return hours < HOURS_PER_DAY * 2 ? `${hours.toFixed(1)} h` : `${(hours / HOURS_PER_DAY).toFixed(1)} d`;
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowPerDay(factSet: any, lines: string[]) {
  const { perDay, listed, capped, source } = factSet.flow;
  lines.push(`### Filed and closed per day — last ${FLOW_DAYS} London days, today partial`);
  lines.push(`Read from ${source}, which returned **${listed}** rows. `
    + (capped ? capNote(factSet.flow) : "That listing is complete, so neither column is a floor for that reason.")
    + " **Closed counts every close** (sweeps and not-planned included) by each row's latest `closedAt`, "
    + "so it is not engineer throughput.");
  lines.push("");
  perDayTable(perDay, lines);
  lines.push("");
}

function perDayTable(perDay: DayCount[], lines: string[]): void {
  const total = (k: "filed" | "closed"): number => perDay.reduce((n, x) => n + x[k], 0);
  lines.push("| day (London) | filed | closed | net |");
  lines.push("|---|---|---|---|");
  for (const { day, filed, closed } of perDay) lines.push(`| ${day} | ${filed} | ${closed} | ${filed - closed >= 0 ? "+" : ""}${filed - closed} |`);
  lines.push(`| **total** | **${total("filed")}** | **${total("closed")}** | **${total("filed") - total("closed")}** |`);
}

/**
 * A listing at its cap loses CLOSED rows before FILED ones: it is ordered by creation, so FILED is complete whenever it reaches back past the window's first day, but a row created before its oldest and closed inside the window is missed.
 * @param given the listing's oldest row and the per-day counts
 * @param given.oldestListed the creation time of the oldest row listed, or null
 * @param given.perDay the filed and closed count of each day of the window
 */
function capNote({ oldestListed, perDay }: { oldestListed: string | null; perDay: { day: string; }[]; }) {
  const reaches = oldestListed !== null && (londonDay(oldestListed) ?? "") < perDay[0].day;
  return "**That is AT the cap, so the listing may be truncated.** "
    + (reaches
      ? `**Filed is complete** (the listing reaches back to a row created ${oldestListed}, before the window's `
        + "first day) and **CLOSED IS A FLOOR** (a row created before that and closed inside the window is missed)."
      : `**BOTH columns are FLOORS** (the listing reaches back only to a row created ${oldestListed}, inside `
        + "the window).");
}
