import { duration, waterfall } from "./waterfall.ts";
import type { Wait } from "./waterfall.ts";
import type { TraceEvent } from "./store.ts";

type Repeat = { kind: string; at: number; phase: string; summary: string; evidence: string[] };
type BarKind = "turn" | "order" | "ci" | "queue" | "review" | "compaction";
type Bar = { id: string; lane: string; kind: BarKind; from: number; to: number; text: string; costUsd?: number | null; model?: string; cause?: string; note?: string; repeat?: Repeat };
type WaitSegment = { lane: string; from: number; to: number; text: string; source: string; inferred: boolean; evidence: string[] };
type Arrow = { order: Bar; turn: Bar };
type Page = { title: string; now: number; wf: ReturnType<typeof waterfall>; model: ReturnType<typeof collect>; axis: ReturnType<typeof axisOf>; dearest: number; layout: ReturnType<typeof layoutOf>; };

export const GATE = "gate";
export const CI_LANE = "CI";
export const QUEUE_LANE = "merge queue";
/** The actors with a lane of their own name; `worker-<n>` and `reviewer-<n>` are the other two kinds. */
const STANDING = ["product-manager", "ceo", "orchestrator"];
const SEAT_LANE = /^(?:worker|reviewer)-\d+$/;
const APPROVED = "APPROVED";
const COST_STEPS = 5;
const COST_DECIMALS = 4;
const SHORT_SHA = 7;

const LAYOUT = { labelWidth: 150, plotWidth: 1250, right: 20, top: 44, rowHeight: 28, rowGap: 4, lanePad: 8, minBarWidth: 4, compactRowHeight: 9, compactAbove: 3, barGap: 1, charWidth: 6.4, textPad: 4, tickTarget: 10 };
const MS_PER_MINUTE = 60 * 1000;
const NICE_STEPS_MS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map((minutes) => minutes * MS_PER_MINUTE);

export const esc = (text: string) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const short = (sha: string | undefined) => (sha ?? "?").slice(0, SHORT_SHA);
const clock = (ms: number) => new Date(ms).toISOString().slice("YYYY-MM-DDT".length, "YYYY-MM-DDTHH:MM:SS".length);
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM:SS".length).replace("T", " ");
const byTime = (a: { from: number; }, b: { from: number; }) => a.from - b.from;

/**
 * The lane a session draws on, or `null` when it has none.
 * @param session the session's name, as the store records it
 */
export const laneOf = (session: string) => (STANDING.includes(session) || SEAT_LANE.test(session) ? session : null);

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

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1f24;--muted:#57606a;--band:#f6f8fa;--band2:#eef1f4;--grid:#d0d7de;--bar:#9fb4cf;--cost1:#cfe3f5;--cost2:#9ec5ea;--cost3:#5f9fd6;--cost4:#2f6fb0;--cost5:#123e73;--costtext:#0b1a2b;--unpriced:#b9bfc7;--ci:#a8d5ba;--queue:#e9c98d;--tick:#59636e;--repeat:#d1242f;--hatch:#8a5a00;--hatchbg:#fff4d6;--infer:#6639ba}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#9aa5b1;--band:#151b23;--band2:#1b222c;--grid:#30363d;--bar:#4a6385;--cost1:#25415f;--cost2:#2f5d8e;--cost3:#3f7fbf;--cost4:#6aa5de;--cost5:#a9d0f5;--costtext:#fff;--unpriced:#4b525b;--ci:#2c5a40;--queue:#6b5420;--tick:#9aa5b1;--repeat:#ff6b72;--hatch:#d9a441;--hatchbg:#2a2210;--infer:#b392f0}}
body{margin:0;padding:16px 20px;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 6px}.sub{color:var(--muted);margin:0 0 12px}
.scroll{overflow-x:auto;border:1px solid var(--grid)}svg{display:block;font:11px system-ui,sans-serif}
.band{fill:var(--band)}.band.alt{fill:var(--band2)}.lanename{fill:var(--fg);font-weight:600;font-size:12px}.grid{stroke:var(--grid);stroke-width:1}.tick{fill:var(--muted)}
.bar rect{stroke:var(--bg);stroke-width:1}.bar text{fill:var(--costtext);pointer-events:none}
.bar.turn rect{fill:var(--unpriced)}.cost1 rect{fill:var(--cost1)}.cost2 rect{fill:var(--cost2)}.cost3 rect{fill:var(--cost3)}.cost4 rect{fill:var(--cost4)}.cost5 rect{fill:var(--cost5)}
.cost4 text,.cost5 text{fill:#fff}.bar.ci rect{fill:var(--ci)}.bar.queue rect{fill:var(--queue)}.bar.order rect,.bar.review rect,.bar.compaction rect{fill:var(--tick)}
.bar.repeat rect{stroke:var(--repeat);stroke-width:3}
.hatchbg{fill:var(--hatchbg)}.hatchline{stroke:var(--hatch);stroke-width:3}.wait rect{stroke:var(--hatch);stroke-width:1}.wait.inferred rect{stroke:var(--infer);stroke-dasharray:4 2;stroke-width:2}
.waittext{fill:var(--fg);font-style:italic}.arrow{stroke:var(--fg);stroke-width:1.2;opacity:.75}.headfill{fill:var(--fg)}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid var(--grid);padding:3px 6px;text-align:left;vertical-align:top}th{background:var(--band)}
td.num{text-align:right;font-variant-numeric:tabular-nums}.red{color:var(--repeat);font-weight:600}.inferred-mark{color:var(--infer);font-weight:600}
.legend span{display:inline-block;margin-right:14px}.sw{display:inline-block;width:14px;height:14px;vertical-align:-2px;margin-right:4px;border:1px solid var(--grid)}
`;

const barRow = (bar: Bar) => `<tr><td>${esc(bar.lane)}</td><td>${bar.kind}</td><td>${clock(bar.from)}</td><td>${bar.to > bar.from ? duration(bar.to - bar.from) : "tick"}</td>`
  + `<td class="num">${bar.kind === "turn" ? (typeof bar.costUsd === "number" ? `$${bar.costUsd.toFixed(COST_DECIMALS)}` : "$?") : ""}</td><td>${esc(bar.cause ?? "")}</td><td>${esc(bar.model ?? "")}</td>`
  + `<td>${esc(bar.text)}${bar.repeat ? ` <span class="red">REPEAT: ${esc(bar.repeat.kind)}</span>` : ""}</td></tr>`;

const waitRow = (wait: WaitSegment) => `<tr><td>${esc(wait.lane)}</td><td>${clock(wait.from)}-${clock(wait.to)}</td><td>${duration(wait.to - wait.from)}</td><td>${esc(wait.source)}</td>`
  + `<td>${wait.inferred ? '<span class="inferred-mark">INFERRED</span> ' : ""}${esc(wait.text)}${wait.evidence.length > 0 ? `<br><small>${wait.evidence.map(esc).join("; ")}</small>` : ""}</td></tr>`;

const repeatRow = (repeat: Repeat) => `<li><span class="red">${esc(repeat.kind)}</span> at ${clock(repeat.at)} (${esc(repeat.phase)}): ${esc(repeat.summary)}</li>`;

/**
 * The swimlane of one row, as one self-contained HTML page.
 * It runs `waterfall` itself, so its repeats and review waits are the waterfall's own reading of the events, not a second one.
 * @param input the page's material: the row's events, the reading's time and the page's title
 * @param input.events `events` as `eventsForRow` returns them
 * @param input.now `now` is the reading's time, which an open run extends to
 * @param input.title the page's title
 */
export function swimlane({ events, now, title }: { events: TraceEvent[]; now: number; title: string; }): string {
  const wf = waterfall({ events, now });
  const model = collect(events, wf, now);
  const axis = axisOf(wf, model, now);
  const dearest = Math.max(0, ...model.bars.map((bar) => (typeof bar.costUsd === "number" ? bar.costUsd : 0)));
  return pageOf({ title, now, wf, model, axis, dearest, layout: layoutOf(model, axis) });
}

function axisOf(wf: ReturnType<typeof waterfall>, model: ReturnType<typeof collect>, now: number) {
  const all = [...model.bars, ...model.waits];
  const start = Math.min(wf.start ?? Infinity, ...all.map((item) => item.from));
  const end = Math.max(wf.end ?? -Infinity, ...all.map((item) => item.to));
  const empty = !Number.isFinite(start);
  return { start: empty ? now : start, end: empty ? now : end, empty };
}

function pageOf(page: Page): string {
  return `${headOf(page.title)}
${subtitleOf(page)}
${legendOf(page.dearest)}
<div class="scroll">${svgOf({ layout: page.layout, axis: page.axis, arrows: page.model.arrows, dearest: page.dearest })}</div>
${waitsSection(page.model)}
${repeatsSection(page.wf)}
${barsSection(page.model)}
${footnoteOf(page.model)}
</body></html>
`;
}

function headOf(title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Swimlane ${esc(title)}</title><style>${STYLE}</style></head>
<body><h1>Swimlane: ${esc(title)}</h1>`;
}

function subtitleOf({ axis, wf, model, now }: Page): string {
  const turns = model.bars.filter((bar) => bar.kind === "turn");
  return `<p class="sub">${axis.empty ? "No record in the store names this row: nothing to draw (widen --since)." : `${stamp(axis.start)} to ${wf.open ? "OPEN" : stamp(axis.end)} UTC, ${duration(axis.end - axis.start)} wall-clock; ${turns.length} turns, ${model.waits.length} waits, ${model.arrows.length} orders joined to the turn they woke, ${wf.repeats.length} repeats. Read ${stamp(now)}Z.`}</p>`;
}

function waitsSection(model: ReturnType<typeof collect>): string {
  return `<h2>Waits</h2><table><thead><tr><th>lane</th><th>from-to</th><th>for</th><th>source</th><th>what was waited on</th></tr></thead><tbody>${model.waits.sort(byTime).map(waitRow).join("") || '<tr><td colspan="5">none recorded</td></tr>'}</tbody></table>`;
}

function repeatsSection(wf: ReturnType<typeof waterfall>): string {
  return `<h2>Repeats</h2>${wf.repeats.length > 0 ? `<ul>${wf.repeats.map(repeatRow).join("")}</ul>` : "<p>none</p>"}`;
}

function barsSection(model: ReturnType<typeof collect>): string {
  return `<h2>Every bar</h2><table><thead><tr><th>lane</th><th>kind</th><th>at</th><th>for</th><th>cost</th><th>cause</th><th>model</th><th>what</th></tr></thead><tbody>${model.bars.sort(byTime).map(barRow).join("")}</tbody></table>`;
}

function footnoteOf(model: ReturnType<typeof collect>): string {
  const unlaned = [...model.unlaned].map(([session, count]) => `${session} (${count})`);
  return `<p class="sub">${unlaned.length > 0 ? `Turns by sessions that have no lane here, not drawn: ${esc(unlaned.join(", "))}. ` : ""}A turn's span is the store's INFERRED model time before its end; a long tool call is in no turn's span, and a wait with no record is not drawn. Cost is the store's own $ per turn; a turn with no price is "$?", never zero. Times are UTC.</p>`;
}

function legendOf(dearest: number) {
  const cost = (step: number) => `<span><i class="sw" style="background:var(--cost${step})"></i>${step === 1 ? "cheapest" : step === COST_STEPS ? `dearest${dearest > 0 ? ` ($${dearest.toFixed(COST_DECIMALS)})` : ""}` : ""}</span>`;
  return `<p class="legend"><span>Turn colour = $ per turn, in ${COST_STEPS} steps up to the dearest turn in this row:</span>${[1, 2, 3, 4, 5].map(cost).join("")}<span><i class="sw" style="background:var(--unpriced)"></i>no price ($?)</span>`
    + `<span><i class="sw" style="background:var(--hatchbg);border-color:var(--hatch)"></i>hatched = WAITING (named in the segment)</span><span><i class="sw" style="border-color:var(--infer);border-style:dashed"></i>dashed = INFERRED wait</span>`
    + `<span><i class="sw" style="border:3px solid var(--repeat)"></i>red outline = a REPEAT</span><span>&rarr; arrow = an order and the turn it woke</span></p>`;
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
function layoutOf(model: { bars: Bar[]; waits: WaitSegment[]; }, axis: { start: number; end: number; }) {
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

function placeLane({ name, top, model, xOf }: { name: string; top: number; model: { bars: Bar[]; waits: WaitSegment[]; }; xOf: (ms: number) => number; }) {
  const packed = pack(model.bars.filter((bar) => bar.lane === name).sort(byTime).map((bar) => ({ bar, x0: xOf(bar.from), x1: Math.max(xOf(bar.to), xOf(bar.from) + LAYOUT.minBarWidth) })));
  const rows = Math.max(1, ...packed.map((item) => item.row + 1));
  const barHeight = rows > LAYOUT.compactAbove ? LAYOUT.compactRowHeight : LAYOUT.rowHeight;
  const bars = packed.map((item) => ({ ...item, h: barHeight, y: top + LAYOUT.lanePad / 2 + item.row * (barHeight + LAYOUT.rowGap) }));
  const waits = model.waits.filter((wait) => wait.lane === name).sort(byTime).map((wait) => ({ wait, x0: xOf(wait.from), x1: Math.max(xOf(wait.to), xOf(wait.from) + LAYOUT.minBarWidth) }));
  const height = rows * (barHeight + LAYOUT.rowGap) + LAYOUT.lanePad + (barHeight < LAYOUT.rowHeight ? LAYOUT.rowHeight - barHeight : 0);
  return { name, top, height, bars, waits };
}

/**
 * A greedy packing of the items of one lane into rows so none overlaps another, each at least `minBarWidth` wide.
 * @param items sorted by `x0`
 */
function pack<T extends { x0: number; x1: number }>(items: T[]): (T & { row: number; })[] {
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
  return NICE_STEPS_MS.find((step) => span / step <= LAYOUT.tickTarget) ?? NICE_STEPS_MS[NICE_STEPS_MS.length - 1];
}

/**
 * The lanes, in the order they are drawn: the standing ones, then workers, reviewers, CI and the queue. Only the lanes with something to draw are kept, except the four a reader looks for.
 * @param used the lane names in use, one per bar or wait
 */
export function lanesOf(used: string[]) {
  const numbered = (kind: string) => [...new Set(used.filter((lane) => lane.startsWith(`${kind}-`)))].sort((a, b) => Number(a.slice(kind.length + 1)) - Number(b.slice(kind.length + 1)));
  return [GATE, ...STANDING, ...numbered("worker"), ...numbered("reviewer"), CI_LANE, QUEUE_LANE];
}

function svgOf({ layout, axis, arrows, dearest }: { layout: ReturnType<typeof layoutOf>; axis: { start: number; }; arrows: Arrow[]; dearest: number; }) {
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

function axisSvg(layout: ReturnType<typeof layoutOf>, axis: { start: number; }) {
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

function collect(events: TraceEvent[], wf: ReturnType<typeof waterfall>, now: number): { bars: Bar[]; waits: WaitSegment[]; arrows: Arrow[]; unlaned: Map<string, number>; } {
  const sorted = events.filter((event) => event.kind !== "gh_call").sort((a, b) => a.at - b.at);
  const wakes = sorted.filter((event) => event.kind === "wake");
  const orders = wakes.map((wake) => orderBar(wake, wf.repeats));
  const drawn = sorted.filter((event) => event.kind === "turn").map(turnBar);
  const turns = drawn.filter((bar) => bar !== null) as Bar[];
  const pulls = [...new Set(sorted.flatMap((event) => (event.source === "github" && typeof event.pr === "number" ? [event.pr] : [])))];
  const bars = [...orders, ...turns, ...ciBars(sorted, now, wf.repeats), ...queueBars(sorted, now, wf.repeats), ...reviewBars(sorted, wf.repeats), ...compactionBars(sorted, wf.repeats)];
  const waits = [...recordedWaits(sorted, now), ...approvedDraftWaits(sorted, wf), ...reviewWaits(wf, pulls)];
  return { bars, waits, arrows: arrowsOf(orders, turns, wakes), unlaned: unlanedTurnsOf(sorted) };
}

function unlanedTurnsOf(events: TraceEvent[]): Map<string, number> {
  const unlaned: Map<string, number> = new Map();
  for (const turn of events.filter((event) => event.kind === "turn" && laneOf(event.session) === null)) unlaned.set(turn.session, (unlaned.get(turn.session) ?? 0) + 1);
  return unlaned;
}

/**
 * A turn's span is the store's inferred wall-clock time before its end.
 * @param turn the turn event, as the store holds it
 * @returns null when the session has no lane
 */
function turnBar(turn: TraceEvent): Bar | null {
  const lane = laneOf(turn.session);
  if (lane === null) return null;
  const span = Math.max(0, turn.wallClockMs ?? 0);
  const cost = typeof turn.costUsd === "number" ? `$${turn.costUsd.toFixed(COST_DECIMALS)}` : "$?";
  const cause = turn.cause ?? "no order recorded";
  const model = turn.model ?? "model unknown";
  return { id: turn.id, lane, kind: "turn", from: turn.at - span, to: turn.at, costUsd: turn.costUsd ?? null, cause, model, text: `${cost} ${cause} ${model}`,
    ...((turn.wallClockMs ?? null) === null ? { note: "no duration recorded: drawn as a tick" } : {}) };
}

function orderBar(wake: TraceEvent, repeats: Repeat[]): Bar {
  const key = wake.causeKey ?? wake.cause ?? "an order";
  const repeat = repeats.find((one) => one.kind === "re-wake with the same cause key" && one.at === wake.at && one.summary === `${wake.session}: ${wake.causeKey}`);
  return { id: wake.id, lane: GATE, kind: "order", from: wake.at, to: wake.at, cause: key, text: `order ${key} to ${wake.session}`, ...(repeat ? { repeat } : {}) };
}

/**
 * One bar per check-run, a run seen twice (running, then done) once, as the waterfall counts it.
 * @param events the row's events, in time order
 * @param now the reading's time, which an open run extends to
 * @param repeats the repeats the waterfall found in the row
 */
function ciBars(events: TraceEvent[], now: number, repeats: Repeat[]): Bar[] {
  const runs: Map<string, TraceEvent> = new Map();
  for (const run of events.filter((event) => event.kind === "ci_run")) {
    const key = `${run.pr}\t${run.headSha}\t${run.name}\t${run.startedAt}`;
    if (replacesSeen(runs.get(key), run)) runs.set(key, run);
  }
  return [...runs.values()].map((run) => {
    const from = run.startedAt ?? run.at;
    const repeat = repeats.find((one) => one.kind === "CI re-run at the same head" && one.at === from);
    return { id: run.id, lane: CI_LANE, kind: "ci", from, to: run.completedAt ?? now, text: `${run.name} ${run.state ?? "running"} at ${short(run.headSha)}`, ...(repeat ? { repeat } : {}) };
  });
}

/**
 * Whether `run` replaces what the map holds for its key: nothing is held for it yet, or the run has completed
 * and so is the one to keep of a run seen twice. PURE.
 * @param held the run the map holds for this key, when it holds one
 * @param run the run just read
 * @returns whether the run replaces what is held
 */
function replacesSeen(held: TraceEvent | undefined, run: TraceEvent): boolean {
  return held === undefined || (run.completedAt !== null && run.completedAt !== undefined);
}

/**
 * Each queue entry, add to its exit (or the merge, or the reading).
 * @param events the row's events, in time order
 * @param now the reading's time, which an entry still queued runs to
 * @param repeats the repeats the waterfall found in the row
 */
function queueBars(events: TraceEvent[], now: number, repeats: Repeat[]): Bar[] {
  const exits = events.filter((event) => event.kind === "removed_from_merge_queue" || event.kind === "merged").sort((a, b) => a.at - b.at);
  return events.filter((event) => event.kind === "added_to_merge_queue").map((add) => {
    const exit = exits.find((event) => event.at >= add.at && event.pr === add.pr);
    const how = exit === undefined ? "still queued" : exit.kind === "merged" || exit.outcome === "merged" ? "merged" : "ejected";
    const repeat = repeats.find((one) => one.kind === "re-queue at the same head" && one.at === add.at);
    return { id: add.id, lane: QUEUE_LANE, kind: "queue", from: add.at, to: exit?.at ?? now, text: `#${add.pr} in the merge queue: ${how}`, ...(repeat ? { repeat } : {}) };
  });
}

/**
 * A review is a tick on its pull request's reviewer lane.
 * @param events the row's events, in time order
 * @param repeats the repeats the waterfall found in the row
 */
function reviewBars(events: TraceEvent[], repeats: Repeat[]): Bar[] {
  return events.filter((event) => event.kind === "reviewed").map((review) => {
    const repeat = repeats.find((one) => one.kind === "second review at the same head" && one.at === review.at);
    return { id: review.id, lane: `reviewer-${review.pr}`, kind: "review", from: review.at, to: review.at, text: `review ${review.state} by ${review.actor} at head ${short(review.headSha)}`, ...(repeat ? { repeat } : {}) };
  });
}

function compactionBars(events: TraceEvent[], repeats: Repeat[]): Bar[] {
  return events.filter((event) => event.kind === "compaction" && laneOf(event.session) !== null).map((event) => {
    const repeat = repeats.find((one) => one.kind === "compaction" && one.at === event.at && one.summary.startsWith(`${event.session} `));
    return { id: event.id, lane: laneOf(event.session) as string, kind: "compaction", from: event.at, to: event.at, text: `${event.session} compacted its window`, ...(repeat ? { repeat } : {}) };
  });
}

/**
 * The first turn of the session each order woke: the first turn ending at or after the delivery and before the session's next order. An order whose session has no lane, or that woke no turn, has no arrow.
 * @param orders the order bars, one per wake, in wake order
 * @param turns the turn bars of the row
 * @param wakes the wake events, in time order
 */
function arrowsOf(orders: Bar[], turns: Bar[], wakes: TraceEvent[]): Arrow[] {
  return orders.flatMap((order, index) => {
    const wake = wakes[index];
    const nextOrder = wakes.slice(index + 1).find((next) => next.session === wake.session);
    const woken = turns.filter((turn) => turn.lane === wake.session && turn.to >= wake.at && (nextOrder === undefined || turn.to < nextOrder.at)).sort((a, b) => a.to - b.to)[0];
    return woken ? [{ order, turn: woken }] : [];
  });
}

/**
 * The waits a RECORD places in time: an order deferred for a busy seat, and each label put on and taken off.
 * @param events the row's events, in time order
 * @param now the reading's time, which closes a label still on
 */
function recordedWaits(events: TraceEvent[], now: number): WaitSegment[] {
  const deferrals = events.filter((event) => event.kind === "deferral").map((event) => ({
    lane: laneOf(event.session) ?? GATE, from: event.startedAt ?? event.at, to: event.completedAt ?? event.at, source: "deferral-log", inferred: false, evidence: [event.id],
    text: `order ${event.causeKey} deferred for busy ${event.session} (${event.how})` }));
  const on: Map<string, TraceEvent> = new Map();
  const labels: WaitSegment[] = [];
  const close = (put: TraceEvent, to: number) => labels.push({ lane: GATE, from: put.at, to, source: "label", inferred: false, evidence: [put.id], text: `label ${put.name} on (put on by ${put.actor})` });
  for (const event of events.filter((one) => one.source === "github" && (one.kind === "labeled" || one.kind === "unlabeled") && one.name)) pairLabelEvent(event, on, close);
  for (const put of on.values()) close(put, now);
  return [...deferrals, ...labels];
}

/** `event` put into `on` when it puts a label on, or `close`d against the event that did when it takes one off. */
function pairLabelEvent(event: TraceEvent, on: Map<string, TraceEvent>, close: (put: TraceEvent, to: number) => void) {
  const key = `${event.row ?? ""}/${event.pr ?? ""}\t${event.name}`;
  const put = on.get(key);
  if (event.kind === "labeled" && !put) on.set(key, event);
  else if (event.kind === "unlabeled" && put) {
    close(put, event.at);
    on.delete(key);
  }
}

/**
 * A draft approved and not yet marked ready, INFERRED as the waterfall infers it (`approvedDraftSource`): it waits on the session the ledger's orders about it went to. The words and the
 * evidence are the waterfall's own, read back from its waits, so the page can never say a different thing about it; the PLACE is the approval to the ready mark.
 * @param events the row's events, in time order
 * @param wf the waterfall of the row, whose approved-draft waits are read back
 */
function approvedDraftWaits(events: TraceEvent[], wf: ReturnType<typeof waterfall>): WaitSegment[] {
  const waits = wf.phases.flatMap((phase) => phase.waits).filter((wait) => wait.source === "approved-draft");
  const pulls = [...new Set(events.flatMap((event) => (event.source === "github" && typeof event.pr === "number" ? [event.pr] : [])))];
  return pulls.flatMap((pr) => approvedDraftWait(pr, events, waits));
}

function approvedDraftWait(pr: number, events: TraceEvent[], waits: Wait[]): WaitSegment[] {
  const approval = events.find((event) => event.kind === "reviewed" && event.pr === pr && event.state === APPROVED);
  const ready = events.find((event) => event.kind === "ready_for_review" && event.pr === pr);
  if (!approval || !ready || approval.at >= ready.at) return [];
  const named = waits.find((wait) => wait.label.startsWith(`approved draft #${pr} `));
  const sessions = events.filter((event) => event.kind === "wake" && event.pr === pr && event.at >= approval.at && event.at <= ready.at).map((event) => event.session);
  const lane = sessions.map(laneOf).find((one) => one !== null) ?? GATE;
  return [{ lane, from: approval.at, to: ready.at, source: "approved-draft", inferred: true, evidence: named?.evidence ?? [], text: named?.label ?? `approved draft #${pr} not yet marked ready` }];
}

/**
 * The waterfall's review runs: a push or ready mark to the review after it, on the reviewer's lane.
 * @param wf the waterfall of the row
 * @param pulls the pull request numbers the row's events name, in the order they first appear
 */
function reviewWaits(wf: ReturnType<typeof waterfall>, pulls: number[]): WaitSegment[] {
  const review = wf.phases.find((phase) => phase.phase === "review");
  return (review?.runs ?? []).map((run) => {
    const pr = Number(/^#(\d+) /.exec(run.label)?.[1] ?? pulls[0]);
    return { lane: `reviewer-${pr}`, from: run.from, to: run.end, source: "review", inferred: false, evidence: [], text: `waiting for a review: ${run.label}${run.state === "open" ? " (still open)" : ""}` };
  });
}
