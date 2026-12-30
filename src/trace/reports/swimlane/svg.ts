/**
 * The picture as inline SVG: the lanes with their bars and waits, the time axis and the orders' arrows.
 */
import { MS_PER_MINUTE } from "../../trace-time.ts";
import { duration } from "../../waterfall/waterfall.ts";
import { clock, esc, stamp } from "./figure-text.ts";
import type { layoutOf } from "./layout.ts";
import { LAYOUT } from "./layout.ts";
import type { AxisBounds } from "./layout.types.ts";
import type { Arrow, Bar } from "./row-model.types.ts";
import type { SvgInput } from "./svg.types.ts";

export const COST_STEPS = 5;
const barClass = (bar: Bar, dearest: number) => ["bar", bar.kind, bar.kind === "turn" ? `cost${costStep(bar, dearest)}` : "", bar.repeat ? "repeat" : ""].filter(Boolean).join(" ");

/**
 * A bar's cost step, 1 (cheapest) to `COST_STEPS`, of the dearest priced turn in the row; `0` for a turn with no price.
 * @param bar the bar whose cost step is wanted
 * @param dearest the cost of the dearest priced turn in the row, in dollars
 */
function costStep(bar: Bar, dearest: number) {
  if (typeof bar.costUsd !== "number" || dearest <= 0) return 0;
  return Math.max(1, Math.ceil((bar.costUsd / dearest) * COST_STEPS));
}

/**
 * The title and the label a bar carries: its words, and what is repeated about it.
 * Every bar carries its cost, cause and model as text too, because a colour is not a reading.
 * @param bar the bar to title
 */
const barTitle = (bar: Bar) => `${bar.text}\n${clock(bar.from)}${bar.to > bar.from ? `-${clock(bar.to)} (${duration(bar.to - bar.from)})` : ""}${bar.note ? `\n${bar.note}` : ""}${bar.repeat ? `\nREPEAT: ${bar.repeat.kind}: ${bar.repeat.summary}` : ""}`;

const DEFS = `<defs><pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" class="hatchbg"/><line x1="0" y1="0" x2="0" y2="8" class="hatchline"/></pattern>`
  + `<marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="headfill"/></marker></defs>`;

export function svgOf({ layout, axis, arrows, dearest }: SvgInput) {
  const width = LAYOUT.labelWidth + LAYOUT.plotWidth + LAYOUT.right;
  const lanes = layout.lanes.map((lane, index) => `<g class="lane" data-lane="${esc(lane.name)}"><rect class="${index % 2 === 0 ? "band" : "band alt"}" x="0" y="${lane.top}" width="${width}" height="${lane.height}"/>`
    + `<text class="lanename" x="8" y="${lane.top + LAYOUT.rowHeight / 2 + 8}">${esc(lane.name)}</text>`
    + `${lane.waits.map((wait) => waitSvg(wait, lane.top, lane.height)).join("")}${lane.bars.map((bar) => barSvg(bar, dearest)).join("")}</g>`);
  return `<svg role="img" aria-labelledby="swim-title" viewBox="0 0 ${width} ${layout.height}" width="${width}" height="${layout.height}"><title id="swim-title">Swimlane timeline, one lane per actor, time running left to right, in UTC</title>${DEFS}`
    + `${axisSvg(layout, axis)}${lanes.join("")}${arrows.map((arrow) => arrowSvg(arrow, layout)).join("")}</svg>`;
}

function barSvg(item: ReturnType<typeof layoutOf>["lanes"][number]["bars"][number], dearest: number) {
  const { bar, x0, x1, y: barTop, h: barHeight } = item;
  const isUnlabelled = bar.kind === "order" || bar.kind === "review" || bar.kind === "compaction" || barHeight < LAYOUT.rowHeight;
  const label = isUnlabelled ? "" : fitted(bar.text, x1 - x0);
  return `<g class="${barClass(bar, dearest)}" id="bar-${esc(bar.id)}" data-lane="${esc(bar.lane)}" data-kind="${bar.kind}"${bar.repeat ? ` data-repeat="${esc(bar.repeat.kind)}"` : ""}><title>${esc(barTitle(bar))}</title>`
    + `<rect x="${x0.toFixed(1)}" y="${barTop}" width="${(x1 - x0).toFixed(1)}" height="${barHeight}" rx="3"/>${label ? `<text x="${(x0 + LAYOUT.textPad).toFixed(1)}" y="${barTop + barHeight / 2 + 4}">${esc(label)}</text>` : ""}</g>`;
}

/**
 * The text that fits in a bar, cut with an ellipsis; none when not even a few characters fit.
 * @param text the words to place
 * @param width the width of the space, in pixels
 */
function fitted(text: string, width: number) {
  const room = Math.floor((width - 2 * LAYOUT.textPad) / LAYOUT.charWidth);
  if (room < 4) return "";
  return text.length <= room ? text : `${text.slice(0, room - 1)}…`;
}

function waitSvg(item: ReturnType<typeof layoutOf>["lanes"][number]["waits"][number], laneTop: number, laneHeight: number) {
  const { wait, x0, x1 } = item;
  const label = fitted(`${wait.inferred ? "INFERRED: " : ""}${wait.text}`, x1 - x0);
  const title = `${wait.inferred ? "INFERRED. " : ""}${wait.text}\n${clock(wait.from)}-${clock(wait.to)} (${duration(wait.to - wait.from)}) [${wait.source}]`;
  return `<g class="wait${wait.inferred ? " inferred" : ""}" data-lane="${esc(wait.lane)}" data-source="${esc(wait.source)}"><title>${esc(title)}</title>`
    + `<rect x="${x0.toFixed(1)}" y="${laneTop + 1}" width="${(x1 - x0).toFixed(1)}" height="${laneHeight - 2}" fill="url(#hatch)"/>${label ? `<text class="waittext" x="${(x0 + LAYOUT.textPad).toFixed(1)}" y="${laneTop + laneHeight - 5}">${esc(label)}</text>` : ""}</g>`;
}

function axisSvg(layout: ReturnType<typeof layoutOf>, axis: Pick<AxisBounds, "start">) {
  const first = Math.ceil(axis.start / layout.ticks) * layout.ticks;
  const ticks = [];
  for (let at = first; at <= axis.start + layout.span; at += layout.ticks) ticks.push(tickSvg(layout, at));
  return ticks.join("");
}

function tickSvg(layout: ReturnType<typeof layoutOf>, at: number) {
  const px = layout.x(at).toFixed(1);
  const label = layout.span > 24 * 60 * MS_PER_MINUTE ? stamp(at).slice("YYYY-".length, "YYYY-MM-DD HH:MM".length) : clock(at).slice(0, "HH:MM".length);
  return `<line class="grid" x1="${px}" y1="${LAYOUT.top - 6}" x2="${px}" y2="${layout.height - LAYOUT.top / 2}"/><text class="tick" x="${px}" y="${LAYOUT.top - 12}" text-anchor="middle">${label}</text>`;
}

/**
 * An order's arrow runs from the foot of its tick on the gate lane to the head of the turn it woke.
 * @param arrow the order and the turn it woke
 * @param arrow.order the order's bar
 * @param arrow.turn the turn the order woke
 * @param layout where every bar sits, as `layoutOf` placed it
 */
function arrowSvg({ order, turn }: Arrow, layout: ReturnType<typeof layoutOf>) {
  const slots = layout.lanes.flatMap((lane) => lane.bars);
  const from = slots.find((item) => item.bar === order);
  const to = slots.find((item) => item.bar === turn);
  if (!from || !to) return "";
  return `<line class="arrow" data-order="${esc(order.id)}" data-turn="${esc(turn.id)}" x1="${from.x0.toFixed(1)}" y1="${from.y + from.h}" x2="${to.x0.toFixed(1)}" y2="${to.y}" marker-end="url(#head)"/>`;
}
