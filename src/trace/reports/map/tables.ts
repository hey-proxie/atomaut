/**
 * The map's tables, which say everything the picture does.
 */
import type { MapModel } from "./across-rows.types.ts";
import { esc, loopMoney, money, span } from "./figure-text.ts";

export function tables(model: MapModel) {
  const nodeRows = model.nodes.map((node) => (node.held
    ? `<tr><td>${esc(node.label)}</td><td>${node.rows}</td><td>${node.id === "merged" ? "end" : span(node.medianWaitMs)}</td><td>${money(node.medianDollars, { floor: node.floor })}</td><td>${node.priced}</td></tr>`
    : `<tr><td>${esc(node.label)}</td><td colspan="4">not held: the store has no event for it, so no row is counted and no edge is drawn</td></tr>`)).join("");
  const edgeRows = model.edges.map((edge) => `<tr><td>${esc(edge.from)}</td><td>${esc(edge.to)}</td><td>${edge.rows}</td></tr>`).join("");
  const loopRows = model.loops.map((loop) => `<tr><td class="loop-row">${esc(loop.label)}</td><td>${loop.count}</td><td>${loop.rows}</td><td>${esc(loopMoney(loop))}</td></tr>`).join("");
  return `<h2>Phases</h2><table><tr><th>phase</th><th>rows</th><th>median wait</th><th>median $ spent there</th><th>rows priced</th></tr>${nodeRows}</table>`
    + `<h2>Steps between phases</h2><table><tr><th>from</th><th>to</th><th>rows that took it</th></tr>${edgeRows}</table>`
    + `<h2>Loops (the waste)</h2><table><tr><th>loop</th><th>times round</th><th>rows</th><th>$ in them</th></tr>${loopRows}</table>`;
}
