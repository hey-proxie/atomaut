/**
 * The map as one self-contained HTML page: its notes, the picture, the tables and the definitions.
 */
import type { MapFilter } from "../map.types.ts";
import type { MapModel, Tally } from "./across-rows.types.ts";
import { day, esc } from "./figure-text.ts";
import { svgOf } from "./graph.ts";
import type { RenderOptions, ValueLabel } from "./page.types.ts";
import { tables } from "./tables.ts";

export const MAP_DEFINITIONS = [
  "PHASES are the chairman's ten (#3494). A row's STEPS are the phases the store has an event for, in the order of those events' times: the graph is DIRECTLY-FOLLOWS, an edge from each step to the next one the same row took, so the map shows the order rows really went in, not the order the process says.",
  "  filed: the row's `filed` event. claimed: its first claim record. build: the first commit of a pull request that closes it. verify: the last commit before that pull request opened. PR: opened. review: the first review. CI: the first check run. queue: the first entry to the merge queue. merged: the row's merge (the last merge of the pull requests that close it).",
  "  build and verify are INFERRED from commit dates (a commit's own date, not the push's): nothing in the store says a verify ran. A row with one commit before its pull request opened has a build of 0. boarded is NOT HELD: no step is drawn for it.",
  "EDGE WIDTH and the number on an edge: how many rows took that step. A row is counted once per edge.",
  "NODE WAIT: the median, over the rows that were in the phase, of the time from entering it to entering the next step (nearest-rank, no interpolation). `merged` has none.",
  "NODE COLOUR and the dollars on a node: the median, over the rows in the phase that have any turn in the store, of the priced dollars of the turns of the row between entering it and the next step. A turn before a row's first step or after its merge is in no node. A phase with no such row is `n/a`; `>=` marks a median in which a row had an unpriced turn.",
  "LOOPS are red, dashed and named, and are drawn beside the steps because a row goes round them as well. review -> rework -> review: a review after an earlier one on the same row; the dollars are the row's turns from each review to the next (the rework and the re-review). queue -> eject -> queue: an exit from the merge queue that did not merge, followed by an entry; the dollars are the row's turns between them. wake -> compaction: a compaction of a session on the row; the dollars are the INPUT side of the first turn after it, which re-reads the window (aggregate.ts's rule). The count is every traversal; the dollars are the priced turns of the rows that have any, and a loop of a row with none is counted and not priced (`>=`).",
  "FILTERS: --repo is the repository of the pull request that merged the row; --week is the Monday-first UTC week of the merge; --cause keeps the rows with at least one wake of that cause (the ledger's cause, the middle part of the key). Every figure on the page is of the rows the filters keep, and the page says which.",
];

const STYLE = `
:root { color-scheme: light; }
body { font: 15px/1.45 system-ui, sans-serif; margin: 1.5rem; color: #1b1b1b; background: #fff; }
h1 { font-size: 1.4rem; margin: 0 0 .25rem; } h2 { font-size: 1.1rem; margin-top: 1.75rem; }
.scroll { overflow-x: auto; border: 1px solid #c8c8c8; padding: .5rem; }
svg text { font: 12px system-ui, sans-serif; fill: #1b1b1b; } svg .name { font-weight: 700; font-size: 13px; }
.edge line, .edge path { stroke: #555; } .edge text { fill: #333; }
.loop line { stroke: #b3261e; stroke-width: 3; stroke-dasharray: 7 4; } .loop text { fill: #b3261e; font-weight: 700; }
.node rect { stroke: #1b1b1b; stroke-width: 1.5; }
.s0 rect { fill: #eaf2fb; } .s1 rect { fill: #bcd7f0; } .s2 rect { fill: #7fb0e0; } .s3 rect { fill: #2b67ad; } .s4 rect { fill: #0b3d7a; }
.s3 text, .s4 text { fill: #fff; }
.na rect, .unheld rect { fill: #e6e6e6; stroke-dasharray: 5 3; } .loopnode rect { fill: #fff; stroke: #b3261e; stroke-dasharray: 7 4; } .loopnode text { fill: #b3261e; }
table { border-collapse: collapse; margin: .5rem 0; } th, td { border: 1px solid #c8c8c8; padding: .25rem .6rem; text-align: left; } th { background: #f0f0f0; }
td.loop-row { color: #b3261e; font-weight: 700; }
.note { color: #444; max-width: 70rem; }
`;

const options = <Value>(entries: Tally<Value>[], show: ValueLabel<Value>) => (entries.length === 0 ? "none held" : entries.map((entry) => `${esc(show(entry.value))} (${entry.rows})`).join(", "));

const EDGE_LEGEND = `<p class="note">Edge width and the number on an edge: rows that took the step. Node colour (darker is dearer), and its dollars: the median spent there. Node wait: the median time there. <strong>Red dashed loops are the waste</strong>, with their counts and dollars. Boarding is not held.</p>`;

/**
 * The page of `model`. `generatedAt` is printed, so the same model prints the same page.
 */
export function renderMap(model: MapModel, { generatedAt }: RenderOptions) {
  return `${pageHead()}
<h1>Across-rows process map</h1>
${rowsNote(model, generatedAt)}
${EDGE_LEGEND}
<div class="scroll">${svgOf(model)}</div>
${tables(model)}
${filtersNote(model.population)}
${definitionsSection()}
</main></body></html>
`;
}

function pageHead() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Across-rows process map</title><style>${STYLE}</style></head>
<body><main>`;
}

function rowsNote(model: MapModel, generatedAt: number) {
  const { window } = model;
  return `<p class="note">${model.rows.length} merged rows (of ${model.population.rows} merged in the window), merged ${esc(new Date(window.from).toISOString())} to ${esc(new Date(window.to).toISOString())}. Filter: ${esc(filterLine(model.filter))}. Generated ${esc(new Date(generatedAt).toISOString())}. ${model.unread} of the rows have no GitHub events in the store beyond their merge, so they are in no edge.</p>`;
}

function filterLine(filter: MapFilter) {
  const parts = [filter.repo === undefined ? null : `repo ${filter.repo}`, filter.week === undefined ? null : `week of ${day(filter.week)}`, filter.cause === undefined ? null : `cause ${filter.cause}`];
  const named = parts.filter((part) => part !== null);
  return named.length === 0 ? "none (every merged row in the window)" : named.join(", ");
}

function filtersNote(unfiltered: MapModel["population"]) {
  return `<h2>Filters</h2>
<p class="note">Narrow with <code>trace --map --repo &lt;r&gt; --week &lt;n&gt; --cause &lt;c&gt;</code>. In the window: repos ${options(unfiltered.repos, String)}; weeks ${options(unfiltered.weeks, day)}; causes of a wake ${options(unfiltered.causes, String)}.</p>`;
}

function definitionsSection() {
  return `<h2>Definitions</h2>
<ul>${MAP_DEFINITIONS.map((line) => `<li class="note">${esc(line.trim())}</li>`).join("")}</ul>`;
}
