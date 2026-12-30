/**
 * The picture of the map as inline SVG: where each node sits, its box and colour, the step edges and the red loops.
 */
import type { Edge, MapModel } from "./across-rows.types.ts";
import { esc, loopMoney, money, span } from "./figure-text.ts";
import type { EdgeOpening, NeighbourEdge, NodeBox, Point, Positions } from "./graph.types.ts";
import { PHASES } from "./phases.ts";

const LAYOUT = { left: 80, gap: 150, width: 104, height: 76, steps: 230, loops: 410, pad: 70, canvas: 480 };
const SHADES = ["s0", "s1", "s2", "s3", "s4"];
const centreX = (column: number) => LAYOUT.left + column * LAYOUT.gap;

export function svgOf(model: MapModel) {
  const where = positions();
  const widest = Math.max(1, ...model.edges.map((edge) => edge.rows));
  const boxes = nodeBoxesOf(model, where);
  const width = centreX(PHASES.length - 1) + LAYOUT.pad + LAYOUT.width / 2;
  const summary = `Process map of ${model.rows.length} merged rows: ${model.edges.length} steps between phases, ${model.loops.map((loop) => `${loop.count} ${loop.label}`).join(", ")}. The tables below give every figure.`;
  return `<svg role="img" aria-labelledby="map-title map-desc" viewBox="0 0 ${width} ${LAYOUT.canvas}" width="${width}" height="${LAYOUT.canvas}">`
    + `<title id="map-title">Across-rows process map</title><desc id="map-desc">${esc(summary)}</desc>`
    + `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#555"/></marker>`
    + `<marker id="arrow-red" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#b3261e"/></marker></defs>`
    + `${model.edges.map((edge) => stepEdge(edge, widest, where)).join("")}${model.loops.map((loop) => loopEdges(loop, where)).join("")}${boxes}</svg>`;
}

function nodeBoxesOf(model: MapModel, where: Positions): string {
  const shade = shadeOf(model.nodes);
  const boxes = model.nodes.map((node) => nodeBox({
    spot: where.get(node.id) as Point, lines: node.held ? [node.label, `${node.rows} rows`, node.id === "merged" ? "end" : `wait ${span(node.medianWaitMs)}`, money(node.medianDollars, { floor: node.floor })] : [node.label, "not held", "no event", "in the store"],
    classes: node.held ? shade(node.medianDollars) : "unheld", id: node.id,
  }));
  const loopBoxes = model.loops.map((loop) => nodeBox({ spot: where.get(loop.via) as Point, lines: [loop.via, `${loop.count}×`, loopMoney(loop)], classes: "loopnode", id: loop.via }));
  const wakeBox = nodeBox({ spot: where.get("wake") as Point, lines: ["wake", `${model.wakes} wakes`], classes: "loopnode", id: "wake" });
  return `${boxes.join("")}${loopBoxes.join("")}${wakeBox}`;
}

function nodeBox({ spot, lines, classes, id }: NodeBox) {
  const left = spot.x - LAYOUT.width / 2;
  const top = spot.y - LAYOUT.height / 2;
  const text = lines.map((line, at) => `<text x="${spot.x}" y="${top + 17 + at * 15}" text-anchor="middle"${at === 0 ? ' class="name"' : ""}>${esc(line)}</text>`).join("");
  return `<g class="node ${classes}" data-phase="${esc(id)}"><rect x="${left}" y="${top}" width="${LAYOUT.width}" height="${LAYOUT.height}" rx="6"/>${text}</g>`;
}

/**
 * The two red edges of `loop`, one each way, beside each other, and the single one of the loop that has no way back, drawn between the positions in `where`.
 */
function loopEdges(loop: MapModel["loops"][number], where: Positions) {
  const from = where.get(loop.from) as Point;
  const via = where.get(loop.via) as Point;
  const title = `<title>loop ${esc(loop.label)}: ${loop.count} times, ${esc(loopMoney(loop))}</title>`;
  const data = `class="loop" data-loop="${loop.id}" data-count="${loop.count}"`;
  const back = loop.id === "compaction" ? "" : `<line x1="${via.x + 22}" y1="${via.y - LAYOUT.height / 2}" x2="${from.x + 22}" y2="${from.y + LAYOUT.height / 2}" marker-end="url(#arrow-red)"/>`;
  const out = loop.id === "compaction"
    ? `<line x1="${from.x + LAYOUT.width / 2}" y1="${from.y}" x2="${via.x - LAYOUT.width / 2}" y2="${via.y}" marker-end="url(#arrow-red)"/>`
    : `<line x1="${from.x - 22}" y1="${from.y + LAYOUT.height / 2}" x2="${via.x - 22}" y2="${via.y - LAYOUT.height / 2}" marker-end="url(#arrow-red)"/>`;
  const labelAt = loop.id === "compaction" ? { x: (from.x + via.x) / 2, y: from.y - 8 } : { x: from.x + 36, y: (from.y + via.y) / 2 };
  return `<g ${data}>${title}${out}${back}<text x="${labelAt.x}" y="${labelAt.y}" ${loop.id === "compaction" ? 'text-anchor="middle"' : ""}>${loop.count}× ${esc(loopMoney(loop))}</text></g>`;
}

function stepEdge(edge: Edge, widest: number, where: Positions) {
  const from = where.get(edge.from) as Point;
  const to = where.get(edge.to) as Point;
  const stroke = (1.5 + (6.5 * edge.rows) / widest).toFixed(1);
  const columns = Math.round((to.x - from.x) / LAYOUT.gap);
  const title = `<title>${esc(edge.from)} to ${esc(edge.to)}: ${edge.rows} rows</title>`;
  const opening = `<g class="edge" data-from="${esc(edge.from)}" data-to="${esc(edge.to)}">${title}`;
  if (Math.abs(columns) === 1) return neighbourEdge({ from, to, columns }, { opening, stroke, label: `${edge.rows}` });
  const curve = arc(from, to, columns);
  return `${opening}<path d="${curve.d}" fill="none" stroke-width="${stroke}" marker-end="url(#arrow)"/>`
    + `<text x="${curve.labelX}" y="${curve.labelY}" text-anchor="middle">${edge.rows}</text></g>`;
}

function neighbourEdge({ from, to, columns }: NeighbourEdge, { opening, stroke, label }: EdgeOpening) {
  const sign = Math.sign(columns);
  const x1 = from.x + sign * (LAYOUT.width / 2);
  const x2 = to.x - sign * (LAYOUT.width / 2);
  return `${opening}<line x1="${x1}" y1="${from.y}" x2="${x2}" y2="${to.y}" stroke-width="${stroke}" marker-end="url(#arrow)"/>`
    + `<text x="${(x1 + x2) / 2}" y="${from.y - 8 + (sign < 0 ? 22 : 0)}" text-anchor="middle">${label}</text></g>`;
}

/** A step from `from` to `to` that skips columns: an arc over the row (forward) or under it (back), higher the further it goes, by `span`, its columns apart, signed. */
function arc(from: Point, to: Point, span: number) {
  const height = (span > 0 ? 24 : 20) + 14 * Math.abs(span);
  const lift = span > 0 ? -1 : 1;
  const edgeY = from.y + (LAYOUT.height / 2) * lift;
  const apex = edgeY + lift * height;
  return { d: `M ${from.x} ${edgeY} Q ${(from.x + to.x) / 2} ${edgeY + lift * height * 2} ${to.x} ${edgeY}`, labelX: (from.x + to.x) / 2, labelY: apex + (lift < 0 ? -5 : 14) };
}

/** The page's position of each node: the ten in a row, the loop nodes under the phase the loop leaves, and `wake` beside `compaction`. */
function positions(): Positions {
  const at = new Map(PHASES.map((phase, column) => [phase.id, { x: centreX(column), y: LAYOUT.steps }]));
  at.set("rework", { x: centreX(PHASES.findIndex((phase) => phase.id === "review")), y: LAYOUT.loops });
  at.set("eject", { x: centreX(PHASES.findIndex((phase) => phase.id === "queue")), y: LAYOUT.loops });
  at.set("wake", { x: centreX(1), y: LAYOUT.loops });
  at.set("compaction", { x: centreX(2), y: LAYOUT.loops });
  return at;
}

function shadeOf(nodes: MapModel["nodes"]) {
  const top = Math.max(0, ...nodes.map((node) => node.medianDollars ?? 0));
  return (dollars: number | null) => (dollars === null ? "na" : SHADES[Math.min(SHADES.length - 1, top === 0 ? 0 : Math.floor((dollars / top) * SHADES.length))]);
}
