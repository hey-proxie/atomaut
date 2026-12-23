/** The phase shares of the week's merged rows and the dearest rows, read from each row's waterfall; a share that does not add up to the whole throws, so a printed table never leaves a part out. */
import { BETWEEN, PHASES, type waterfall } from "../waterfall.ts";
import { DEAREST } from "./constants.ts";
import { total } from "./tallies.ts";
import type { rowFigures } from "./row-figures.ts";

const SUM_TOLERANCE = 1e-9;
export type Waterfall = ReturnType<typeof waterfall>;

/**
 * The eight phases and `between`, in the order the report counts them.
 * @param wf the waterfall of one merged row
 */
const countedPhases = (wf: Waterfall) => [...wf.phases, wf.between];

/**
 * Each phase's share of the rows' whole wall-clock and whole dollars. The denominators are the rows' OWN totals (their wall-clock from the first phase's start to the last one's end, and
 * the dollars of all their turns), not the sum of the phases, so the shares add up to the whole only if every moment and every turn is in exactly one phase, and a share that does not
 * sum to the whole THROWS: a printed table that leaves a part out would look complete.
 * `waterfalls` are only those with a phase record (`start` not null): a row with none has turns and no phases, and its turns would sit in `between`.
 */
export function phaseShares(waterfalls: Waterfall[]) {
  const wallClockMs = total(waterfalls.map((wf) => wf.whole.wallClockMs));
  const dollars = total(waterfalls.map((wf) => wf.spend.dollars));
  const shares = [...PHASES, BETWEEN].map((phase) => shareOfPhase(phase, waterfalls, { wallClockMs, dollars }));
  checkSharesAddUp(shares, { wallClockMs, dollars });
  return { rows: waterfalls.length, wallClockMs, dollars, unpriced: total(waterfalls.map((wf) => wf.spend.unpriced)), shares };
}

function shareOfPhase(phase: string, waterfalls: Waterfall[], { wallClockMs, dollars }: { wallClockMs: number; dollars: number; }) {
  const own = waterfalls.flatMap((wf) => countedPhases(wf).filter((one) => one.phase === phase));
  const exclusiveMs = total(own.map((one) => one.exclusiveMs));
  const spent = total(own.map((one) => one.spend.dollars));
  return { phase, exclusiveMs, wallShare: wallClockMs > 0 ? exclusiveMs / wallClockMs : null, dollars: spent, dollarShare: dollars > 0 ? spent / dollars : null, unpriced: total(own.map((one) => one.spend.unpriced)) };
}

function checkSharesAddUp(shares: ReturnType<typeof shareOfPhase>[], { wallClockMs, dollars }: { wallClockMs: number; dollars: number; }) {
  for (const [name, key, whole] of ([["wall-clock", "wallShare", wallClockMs], ["dollars", "dollarShare", dollars]] as const)) {
    const added = total(shares.map((share) => share[key] ?? 0));
    if (whole > 0 && Math.abs(added - 1) > SUM_TOLERANCE) throw new Error(`the phase shares of ${name} add up to ${added}, not the whole: refusing to print a table that leaves a part out`);
  }
}

/**
 * The dearest first; a tie in dollars is broken by tokens, then by row number, so two runs print the same list.
 * @param rows the merged rows of the week, as figures
 */
export function dearest(rows: ReturnType<typeof rowFigures>[]) {
  return rows.filter((row) => row.dollars !== null)
    .sort((a, b) => (b.dollars as number) - (a.dollars as number) || (b.tokens as number) - (a.tokens as number) || a.row - b.row).slice(0, DEAREST);
}

/**
 * The phase whose turns cost most of the row, and the phase with the most wall-clock to itself. A waterfall with no phase record has none: its turns would all fall in `between`,
 * which would read as a finding about the row when it is only the absence of the row's GitHub history.
 * @param wf the waterfall of one merged row
 */
export function dearestPhase(wf: Waterfall) {
  if (wf.start === null) return { costliest: null, longest: null };
  const parts = countedPhases(wf);
  const costly = [...parts].sort((a, b) => b.spend.dollars - a.spend.dollars)[0];
  const long = [...parts].sort((a, b) => b.exclusiveMs - a.exclusiveMs)[0];
  return {
    costliest: wf.spend.priced > 0 && costly ? { phase: costly.phase, dollars: costly.spend.dollars, share: costly.spend.dollars / wf.spend.dollars, floor: wf.spend.unpriced > 0 } : null,
    longest: wf.whole.wallClockMs > 0 && long ? { phase: long.phase, ms: long.exclusiveMs, share: long.exclusiveMs / wf.whole.wallClockMs } : null,
  };
}
