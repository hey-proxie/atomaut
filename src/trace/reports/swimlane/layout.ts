/**
 * Where everything sits: the time axis, the lanes, and the rows the bars of a lane are packed into.
 */
import { MS_PER_MINUTE } from "../../trace-time.ts";
import type { waterfall } from "../../waterfall/waterfall.ts";
import { lanesOf } from "./lanes.ts";
import type { AxisBounds, ItemBounds, LanePlacement, PackedItem } from "./layout.types.ts";
import { byTime } from "./row-model.ts";
import type { BarsAndWaits, SwimlaneModel } from "./row-model.types.ts";

export const LAYOUT = { labelWidth: 150, plotWidth: 1250, right: 20, top: 44, rowHeight: 28, rowGap: 4, lanePad: 8, minBarWidth: 4, compactRowHeight: 9, compactAbove: 3, barGap: 1, charWidth: 6.4, textPad: 4, tickTarget: 10 };

const NICE_STEPS_MS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10_080].map((minutes) => minutes * MS_PER_MINUTE);

export function axisOf(wf: ReturnType<typeof waterfall>, model: SwimlaneModel, now: number) {
  const all = [...model.bars, ...model.waits];
  const start = Math.min(wf.start ?? Infinity, ...all.map((item) => item.from));
  const end = Math.max(wf.end ?? -Infinity, ...all.map((item) => item.to));
  const isEmpty = !Number.isFinite(start);
  return { start: isEmpty ? now : start, end: isEmpty ? now : end, empty: isEmpty };
}

/**
 * Where everything sits. The axis is linear, so a two-hour wait is two hours wide: that is the picture asked for.
 * A lane of many parallel bars (thirty check-runs at once) is drawn thin, with its words in the table, rather than a page tall.
 * A thin lane keeps room for its name.
 * @param model the bars and waits to place
 * @param model.bars the bars to place
 * @param model.waits the waits to place
 * @param axis the first and last instants the picture covers, in milliseconds
 * @param axis.start the first instant the picture covers
 * @param axis.end the last instant the picture covers
 */
export function layoutOf(model: BarsAndWaits, axis: AxisBounds) {
  const span = Math.max(axis.end - axis.start, MS_PER_MINUTE);
  const xOf = (ms: number) => LAYOUT.labelWidth + ((ms - axis.start) / span) * LAYOUT.plotWidth;
  const lanes = lanesOf([...model.bars, ...model.waits].map((item) => item.lane));
  let top = LAYOUT.top;
  const placed = lanes.map((name) => {
    const lane = placeLane({ name, top, model, xOf });
    top += lane.height;
    return lane;
  });
  return { x: xOf, lanes: placed, height: top + LAYOUT.top / 2, ticks: tickStep(span), span };
}

function placeLane({ name, top, model, xOf }: LanePlacement) {
  const packed = pack(model.bars.filter((bar) => bar.lane === name).toSorted(byTime).map((bar) => ({ bar, x0: xOf(bar.from), x1: Math.max(xOf(bar.to), xOf(bar.from) + LAYOUT.minBarWidth) })));
  const rows = Math.max(1, ...packed.map((item) => item.row + 1));
  const barHeight = rows > LAYOUT.compactAbove ? LAYOUT.compactRowHeight : LAYOUT.rowHeight;
  const bars = packed.map((item) => ({ ...item, h: barHeight, y: top + LAYOUT.lanePad / 2 + item.row * (barHeight + LAYOUT.rowGap) }));
  const waits = model.waits.filter((wait) => wait.lane === name).toSorted(byTime).map((wait) => ({ wait, x0: xOf(wait.from), x1: Math.max(xOf(wait.to), xOf(wait.from) + LAYOUT.minBarWidth) }));
  const height = rows * (barHeight + LAYOUT.rowGap) + LAYOUT.lanePad + (barHeight < LAYOUT.rowHeight ? LAYOUT.rowHeight - barHeight : 0);
  return { name, top, height, bars, waits };
}

/**
 * A greedy packing of the items of one lane into rows so none overlaps another, each at least `minBarWidth` wide.
 * @param items sorted by `x0`
 */
function pack<T extends ItemBounds>(items: T[]): PackedItem<T>[] {
  const ends: number[] = [];
  return items.map((item) => {
    let row = ends.findIndex((end) => end <= item.x0);
    if (row === -1) row = ends.length;
    ends[row] = item.x1 + LAYOUT.barGap;
    return { ...item, row };
  });
}

/**
 * @param span the span of the axis, in milliseconds
 * @returns the tick interval that gives about `tickTarget` ticks
 */
function tickStep(span: number): number {
  return NICE_STEPS_MS.find((step) => span / step <= LAYOUT.tickTarget) ?? Math.max(...NICE_STEPS_MS);
}
