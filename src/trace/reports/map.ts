/**
 * a11ign/a11ign#3514 (slice 7 of #3494): `trace --map` -- THE ACROSS-ROWS PROCESS MAP. A directly-follows graph of the merged rows' phases, as ONE self-contained HTML page:
 * the picture of #3513's numbers.
 *
 * A PURE FUNCTION over what the store holds, like `aggregate/`: it opens no file and calls no `gh`. `processMap` builds the model from the store's events and the merged pull
 * requests; `renderMap` writes the page; `buildMap` is both. The page has no script, no stylesheet link and no URL: the SVG is inline, and the table under it says everything the
 * picture does, so a reader who cannot see the colours loses nothing.
 *
 * NEVER A NODE FROM NOTHING. `boarded` is a node of the chairman's ten, and the store holds no event for it (a board status change is a GraphQL project field, and the store is
 * REST only), so it is drawn marked `not held` with no edge and no figure. A row whose GitHub events were not read has only its merge, and is counted apart.
 * NEVER ZERO FOR UNKNOWN. A phase with no priced turn prints `n/a`, a figure with an unpriced turn in it is a FLOOR (`>=`), and a row with no turn in the store has no dollars.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import { mergedRows, rowsClosedBy } from "../../readings/wakes-per-row.ts";
import { nearestRank, weekStart } from "../aggregate/tallies.ts";
import type { TraceEvent } from "../store.ts";
import { costOf } from "../store.ts";
import type { ClosedMaps, CloseRowsInput, CommitTimes, Edge, EdgeOpening, EntryTimesInput, EventIndex, Keys, Loop, LoopFigures, LoopInput, MapFilter, MapInput, MapModel, MapPageInput, MergedEntry, ModelParts, MoneyOptions, NeighbourEdge, NodeBox, Phase, Point, Positions, RenderOptions, RowPath, RowPathInput, RowRef, Spend, Step, Tally, TimeOf, ValueLabel } from "./map.types.ts";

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

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_SECOND = 1000;
const MEDIAN = 50;
const SMALL_DOLLARS = 0.01;

export const PHASES: Phase[] = [
  { id: "filed", label: "filed" }, { id: "boarded", label: "boarded" }, { id: "claimed", label: "claimed" }, { id: "build", label: "build" }, { id: "verify", label: "verify" },
  { id: "pr", label: "PR" }, { id: "review", label: "review" }, { id: "ci", label: "CI" }, { id: "queue", label: "queue" }, { id: "merged", label: "merged" },
];
/** The phases the store holds no event for: drawn, and never given a step. */
const NOT_HELD_PHASES = new Set(["boarded"]);
/** The loops, and the nodes the loop adds beside the ten. */
export const LOOPS = [
  { id: "review", label: "review -> rework -> review", via: "rework", from: "review" },
  { id: "queue", label: "queue -> eject -> queue", via: "eject", from: "queue" },
  { id: "compaction", label: "wake -> compaction", via: "compaction", from: "wake" },
];

/**
 * The key of pull request `number` in `repo`, or in the row's own repository when `repo` is null (`keys` names it). This repeats `aggregate/`'s placement, which is not exported; the test pins the two to the same dollars per row.
 * @param keys the row repository and the pull requests' keys
 * @param repository the pull request's repository, or null for the row's own
 * @param number the pull request's number
 */
const prKey = (keys: Keys, repository: string | null, number: number) => `${repository === null ? keys.rowRepo : `${keys.org}/${repository}`}#${number}`;

const isNumber = (value: unknown): value is number => typeof value === "number";

const spendOf = (turns: TraceEvent[]): Spend => spendBetween(turns, -Infinity, Infinity);

/** The priced dollars of `turns` at or after `from` and before `to`. */
function spendBetween(turns: TraceEvent[], from: number, to: number): Spend {
  let dollars = 0;
  let isFloor = false;
  const inWindow = turns.filter((candidate) => candidate.at >= from && candidate.at < to);
  for (const turn of inWindow) {
    if (typeof turn.costUsd === "number") dollars += turn.costUsd;
    else isFloor = true;
  }
  return { dollars, floor: isFloor };
}

const loopOf = (spends: Spend[]): Loop => ({ count: spends.length, dollars: spends.reduce((sum, spend) => sum + spend.dollars, 0), floor: spends.some((spend) => spend.floor) });

/** @param ms the UTC day, as `YYYY-MM-DD` */
const day = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DD".length);

const median = (values: number[]): number | null => nearestRank(values, MEDIAN);

const esc = (text: unknown) => String(text).replaceAll('&', "&amp;").replaceAll('<', "&lt;").replaceAll('>', "&gt;").replaceAll('"', "&quot;").replaceAll('\'', "&#39;");

const money = (value: number | null, { floor = false }: MoneyOptions = {}) => (value === null ? "n/a" : `${floor ? ">= " : ""}$${value.toFixed(value >= SMALL_DOLLARS ? 2 : 4)}`);

/** The dollars of `loop`: `n/a` when no row of it had a priced turn. */
const loopMoney = (loop: LoopFigures) => (loop.count === 0 ? "$0.00" : (loop.priced === 0 ? "n/a" : money(loop.dollars, { floor: loop.floor })));

const LAYOUT = { left: 80, gap: 150, width: 104, height: 76, steps: 230, loops: 410, pad: 70, canvas: 480 };
const SHADES = ["s0", "s1", "s2", "s3", "s4"];

const centreX = (column: number) => LAYOUT.left + column * LAYOUT.gap;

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

/** The page of `input` (the store's events and what `processMap` reads), as of `generatedAt`. */
export function buildMap({ generatedAt, ...input }: MapPageInput) {
  return renderMap(processMap(input), { generatedAt });
}

/**
 * The model of the map: nodes, edges and loops over the rows the filters keep. `events`, `pulls` and `rowRepo` are the store's; `window` bounds the merged rows, and `filter` keeps some of them.
 */
export function processMap({ events, pulls, rowRepo, window, filter = {} }: MapInput) {
  const keys = keysOf(pulls, rowRepo);
  const index = indexEvents(events, keys);
  const population = mergedRows(pulls, window, rowRepo);
  const chosen = population.filter((entry) => kept(entry, filter, index.wakes));
  return modelOf({ window, filter, population, chosen, index, rows: chosen.map((entry) => rowPath({ entry, keys, index })) });
}

function modelOf({ window, filter, population, chosen, index, rows }: ModelParts) {
  return {
    window, filter, rows: rows.map(summaryOf), population: populationOf(population, index.wakes),
    nodes: nodesOf(rows), edges: edgesOf(rows), loops: foldLoops(rows),
    wakes: chosen.reduce((sum, entry) => sum + (index.wakes.get(entry.row) ?? []).length, 0),
    unread: rows.filter((row) => row.steps.length < 2).length,
  };
}

function summaryOf({ row, repo, mergedAt, steps, held, totalDollars, totalFloor }: RowPath) {
  return { row, repo, mergedAt, steps: steps.length, held, totalDollars, totalFloor };
}

function populationOf(population: ReturnType<typeof mergedRows>, wakes: Map<number, TraceEvent[]>) {
  return { rows: population.length, repos: tally(population.map((entry) => entry.repo)), weeks: tally(population.map((entry) => weekStart(entry.mergedAt))), causes: causesOf(population, wakes) };
}

function foldLoops(rows: RowPath[]) {
  return LOOPS.map((loop) => {
    const found = rows.map((row) => ({ held: row.held, loop: row.loops[loop.id] })).filter((entry) => entry.loop.count > 0);
    const count = found.reduce((sum, entry) => sum + entry.loop.count, 0);
    const priced = found.filter((entry) => entry.held || loop.id === "compaction");
    return { ...loop, count, rows: found.length, dollars: priced.reduce((sum, entry) => sum + entry.loop.dollars, 0), priced: priced.length,
      floor: found.some((entry) => entry.loop.floor || !(entry.held || loop.id === "compaction")) };
  });
}

/**
 * The steps between phases over `rows`, each counted once per row that took it: a row enters a phase once, so its consecutive pairs are all different.
 */
function edgesOf(rows: RowPath[]): Edge[] {
  const counts: Map<string, number> = new Map();
  for (const row of rows) {
    for (const [at, step] of row.steps.slice(1).entries()) {
      const key = `${row.steps[at].phase}>${step.phase}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].map(([key, count]) => ({ from: key.split(">", 1)[0], to: key.split(">", 2)[1], rows: count })).toSorted((a, b) => b.rows - a.rows || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

function nodesOf(rows: RowPath[]) {
  return PHASES.map((phase) => {
    const visits = rows.flatMap((row) => row.visits.filter((visit) => visit.phase === phase.id));
    const spends = visits.flatMap((visit) => (visit.spend ? [visit.spend] : []));
    return {
      id: phase.id, label: phase.label, held: !NOT_HELD_PHASES.has(phase.id), rows: visits.length,
      medianWaitMs: median(visits.flatMap((visit) => (visit.waitMs === null ? [] : [visit.waitMs]))),
      medianDollars: median(spends.map((spend) => spend.dollars)), floor: spends.some((spend) => spend.floor), priced: spends.length,
    };
  });
}

/**
 * Every index the map reads, in one pass over `events`, each list in time order, with the rows of each event placed by `keys`.
 */
function indexEvents(events: TraceEvent[], keys: Keys) {
  const sorted = events.toSorted((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const index: EventIndex = { turns: new Map(), wakes: new Map(), compactions: new Map(), ofPr: new Map(), ofRow: new Map(), bySession: new Map() };
  for (const event of sorted) indexEvent(index, event, keys);
  return index;
}

function indexEvent(index: EventIndex, event: TraceEvent, keys: Keys) {
  if (event.kind === "turn") pushTo(index.bySession, event.session, event);
  if (event.source === "github") {
    if (typeof event.pr === "number") pushTo(index.ofPr, prKey(keys, event.repo, event.pr), event);
    else if (typeof event.row === "number") pushTo(index.ofRow, event.row, event);
    return;
  }
  const target = { turn: index.turns, wake: index.wakes, compaction: index.compactions }[event.kind as "turn"];
  if (target) for (const row of rowsOf(event, keys)) pushTo(target, row, event);
}

function rowsOf(event: TraceEvent, keys: Keys): number[] {
  const rows = new Set([event.row, ...(event.rows ?? []), ...(event.touchedRows ?? [])].filter(isNumber));
  const named = [event.pr, ...(event.prs ?? [])].filter(isNumber).map((pr) => prKey(keys, event.repo, pr));
  named.push(...(event.touchedPrs ?? []).map((pr) => prKey(keys, null, pr)));
  for (const key of named) {
    const closedRows = keys.prRows.get(key) ?? [];
    for (const row of closedRows) rows.add(row);
  }
  return [...rows];
}

function pushTo<T>(map: Map<number | string, T[]>, key: number | string, value: T) {
  map.set(key, [...(map.get(key) ?? []), value]);
}

/**
 * One row, from `entry`, `keys` and `index`: its steps, the dollars and wait in each, and the loops it went round.
 */
function rowPath({ entry, keys, index }: RowPathInput): RowPath {
  const prEvents = (keys.rowPrs.get(entry.row) ?? []).flatMap((key) => index.ofPr.get(key) ?? []).toSorted((a, b) => a.at - b.at);
  const own = index.ofRow.get(entry.row) ?? [];
  const turns = index.turns.get(entry.row) ?? [];
  const steps = stepsOf(entryTimes({ entry, own, prEvents }));
  const isHeld = turns.length > 0;
  const visits = visitsOf(steps, turns);
  const total = spendOf(turns);
  return { ...entry, steps, visits, held: isHeld, totalDollars: isHeld ? total.dollars : null, totalFloor: total.floor,
    loops: loopsOf({ prEvents, turns, compactions: index.compactions.get(entry.row) ?? [], bySession: index.bySession }) };
}

function visitsOf(steps: Step[], turns: TraceEvent[]) {
  return steps.map((step, at) => {
    const next = steps[at + 1];
    return { phase: step.phase, waitMs: next ? next.at - step.at : null, spend: next && turns.length > 0 ? spendBetween(turns, step.at, next.at) : null };
  });
}

/**
 * The time each phase the store holds an event for was first entered, from `entry` (its merge), `own` and `prEvents`.
 */
function entryTimes({ entry, own, prEvents }: EntryTimesInput): Record<string, number | undefined> {
  const opened = earliest(prEvents, "opened");
  return {
    filed: earliest(own, "filed"), claimed: earliest(own, "claimed"), ...commitTimes(prEvents, opened), pr: opened, review: earliest(prEvents, "reviewed"),
    ci: earliest(prEvents, "ci_run", (event) => event.startedAt ?? event.at), queue: earliest(prEvents, "added_to_merge_queue"), merged: entry.mergedAt,
  };
}

function commitTimes(prEvents: TraceEvent[], opened: number | undefined): CommitTimes {
  if (opened === undefined) return {};
  const before = prEvents.filter((event) => event.kind === "head_moved" && event.at <= opened).map((event) => event.at);
  return before.length === 0 ? {} : { build: Math.min(...before), verify: Math.max(...before) };
}

function earliest(events: TraceEvent[], kind: string, timeOf: TimeOf = (event) => event.at): number | undefined {
  const times = events.filter((event) => event.kind === kind).map(timeOf);
  return times.length === 0 ? undefined : Math.min(...times);
}

/** The steps of `times` in the order of their times; a tie keeps the order of the ten. */
function stepsOf(times: Record<string, number | undefined>): Step[] {
  const held = PHASES.filter((phase) => !NOT_HELD_PHASES.has(phase.id) && times[phase.id] !== undefined);
  return held.map((phase) => ({ phase: phase.id, at: times[phase.id] as number })).toSorted((a, b) => a.at - b.at);
}

/**
 * Each loop the row went round, from `prEvents`, `turns`, `compactions` and `bySession`, with its dollars from the row's turns. A row with no turn in the store has loops that are counted and not priced.
 */
function loopsOf({ prEvents, turns, compactions, bySession }: LoopInput): Record<string, Loop> {
  const isHeld = turns.length > 0;
  const priced = (windows: [number, number][]) => loopOf(windows.map(([from, to]) => (isHeld ? spendBetween(turns, from, to) : { dollars: 0, floor: true })));
  return {
    review: priced(reviewLoops(prEvents)), queue: priced(queueLoops(prEvents)),
    compaction: loopOf(compactions.map((compaction) => compactionSpend(compaction, bySession.get(compaction.session) ?? []))),
  };
}

/** The input side of the first turn of `sessionTurns` the session took after `compaction`: what re-reading the window cost. A subagent's turn is its own context, not the session re-reading its window, so it is skipped (as `aggregate` does). */
function compactionSpend(compaction: TraceEvent, sessionTurns: TraceEvent[]): Spend {
  const next = sessionTurns.find((turn) => !turn.sidechain && turn.at > compaction.at && turn.tokens);
  const cost = next?.tokens ? costOf(next.model, { ...next.tokens, output: 0 }) : null;
  return { dollars: cost ?? 0, floor: cost === null };
}

/** The windows in `prEvents` from an exit that did not merge to the next entry. */
function queueLoops(prEvents: TraceEvent[]): [number, number][] {
  const entries = prEvents.filter((event) => event.kind === "added_to_merge_queue").map((event) => event.at);
  const ejects = prEvents.filter((event) => event.kind === "removed_from_merge_queue" && event.outcome === "unmerged").map((event) => event.at);
  return ejects.flatMap((eject) => {
    const later = entries.filter((time) => time >= eject);
    return later.length === 0 ? [] : [[eject, Math.min(...later)] as [number, number]];
  });
}

/** The windows in `prEvents` between a review and the next one. */
function reviewLoops(prEvents: TraceEvent[]): [number, number][] {
  const times = prEvents.filter((event) => event.kind === "reviewed").map((event) => event.at).toSorted((a, b) => a - b);
  return times.slice(1).map((time, index) => [times[index], time]);
}

/** What `values` holds across the unfiltered window, so a reader knows what to ask for. */
function tally<T extends string | number>(values: T[]): Tally<T>[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const sizes = (left: Tally<T>, right: Tally<T>) => (typeof left.value === "number" && typeof right.value === "number" ? left.value - right.value : compareCodeUnits(String(left.value), String(right.value)));
  return [...counts].map(([value, rows]) => ({ value, rows })).toSorted(sizes);
}

/** The causes the window's rows were woken by, from `population` and `wakes`, each counted once per row. A wake with no cause cannot be asked for with `--cause`, so it is not listed. */
function causesOf(population: RowRef[], wakes: Map<number, TraceEvent[]>) {
  const causes = population.flatMap((entry) => [...new Set((wakes.get(entry.row) ?? []).flatMap((wake) => (typeof wake.cause === "string" ? [wake.cause] : [])))]);
  return tally(causes);
}

function keysOf(pulls: PullRequest[], rowRepository: string): Keys {
  const maps: ClosedMaps = { prRows: new Map(), rowPrs: new Map() };
  for (const pull of pulls) {
    const closedRows = rowsClosedBy(pull.body ?? "", rowRepository);
    closeRows({ maps, key: `${pull.repo}#${pull.number}`, rows: closedRows });
  }
  return { rowRepo: rowRepository, org: rowRepository.split("/", 1)[0], prRows: maps.prRows, rowPrs: maps.rowPrs };
}

/**
 * Records that the pull request `key` closes each of `rows`, both ways: from the pull request to its rows, and from each row to its pull requests.
 * @param options the two maps, the pull request key and the rows it closes
 * @param options.maps the rows of each pull request, and the pull requests of each row
 * @param options.key the pull request key
 * @param options.rows the rows the pull request closes
 */
function closeRows({ maps, key, rows }: CloseRowsInput) {
  for (const row of rows) {
    maps.prRows.set(key, [...(maps.prRows.get(key) ?? []), row]);
    maps.rowPrs.set(row, [...(maps.rowPrs.get(row) ?? []), key]);
  }
}

function kept(entry: MergedEntry, filter: MapFilter, wakes: Map<number, TraceEvent[]>) {
  if (filter.repo !== undefined && entry.repo !== filter.repo && entry.repo.split("/", 2)[1] !== filter.repo) return false;
  if (filter.week !== undefined && weekStart(entry.mergedAt) !== filter.week) return false;
  return filter.cause === undefined || (wakes.get(entry.row) ?? []).some((wake) => wake.cause === filter.cause);
}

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

function rowsNote(model: ReturnType<typeof processMap>, generatedAt: number) {
  const { window } = model;
  return `<p class="note">${model.rows.length} merged rows (of ${model.population.rows} merged in the window), merged ${esc(new Date(window.from).toISOString())} to ${esc(new Date(window.to).toISOString())}. Filter: ${esc(filterLine(model.filter))}. Generated ${esc(new Date(generatedAt).toISOString())}. ${model.unread} of the rows have no GitHub events in the store beyond their merge, so they are in no edge.</p>`;
}

function filtersNote(unfiltered: ReturnType<typeof populationOf>) {
  return `<h2>Filters</h2>
<p class="note">Narrow with <code>trace --map --repo &lt;r&gt; --week &lt;n&gt; --cause &lt;c&gt;</code>. In the window: repos ${options(unfiltered.repos, String)}; weeks ${options(unfiltered.weeks, day)}; causes of a wake ${options(unfiltered.causes, String)}.</p>`;
}

function definitionsSection() {
  return `<h2>Definitions</h2>
<ul>${MAP_DEFINITIONS.map((line) => `<li class="note">${esc(line.trim())}</li>`).join("")}</ul>`;
}

function svgOf(model: ReturnType<typeof processMap>) {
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

function nodeBoxesOf(model: ReturnType<typeof processMap>, where: Positions): string {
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
function loopEdges(loop: ReturnType<typeof foldLoops>[number], where: Positions) {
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

function shadeOf(nodes: ReturnType<typeof processMap>["nodes"]) {
  const top = Math.max(0, ...nodes.map((node) => node.medianDollars ?? 0));
  return (dollars: number | null) => (dollars === null ? "na" : SHADES[Math.min(SHADES.length - 1, top === 0 ? 0 : Math.floor((dollars / top) * SHADES.length))]);
}

function span(ms: number | null) {
  if (ms === null) return "n/a";
  if (ms < MS_PER_MINUTE) return `${Math.round(ms / MS_PER_SECOND)}s`;
  if (ms < MS_PER_HOUR) return `${Math.round(ms / MS_PER_MINUTE)}m`;
  return ms < MS_PER_DAY ? `${(ms / MS_PER_HOUR).toFixed(1)}h` : `${(ms / MS_PER_DAY).toFixed(1)}d`;
}

function filterLine(filter: MapFilter) {
  const parts = [filter.repo === undefined ? null : `repo ${filter.repo}`, filter.week === undefined ? null : `week of ${day(filter.week)}`, filter.cause === undefined ? null : `cause ${filter.cause}`];
  const named = parts.filter((part) => part !== null);
  return named.length === 0 ? "none (every merged row in the window)" : named.join(", ");
}

function tables(model: ReturnType<typeof processMap>) {
  const nodeRows = model.nodes.map((node) => (node.held
    ? `<tr><td>${esc(node.label)}</td><td>${node.rows}</td><td>${node.id === "merged" ? "end" : span(node.medianWaitMs)}</td><td>${money(node.medianDollars, { floor: node.floor })}</td><td>${node.priced}</td></tr>`
    : `<tr><td>${esc(node.label)}</td><td colspan="4">not held: the store has no event for it, so no row is counted and no edge is drawn</td></tr>`)).join("");
  const edgeRows = model.edges.map((edge) => `<tr><td>${esc(edge.from)}</td><td>${esc(edge.to)}</td><td>${edge.rows}</td></tr>`).join("");
  const loopRows = model.loops.map((loop) => `<tr><td class="loop-row">${esc(loop.label)}</td><td>${loop.count}</td><td>${loop.rows}</td><td>${esc(loopMoney(loop))}</td></tr>`).join("");
  return `<h2>Phases</h2><table><tr><th>phase</th><th>rows</th><th>median wait</th><th>median $ spent there</th><th>rows priced</th></tr>${nodeRows}</table>`
    + `<h2>Steps between phases</h2><table><tr><th>from</th><th>to</th><th>rows that took it</th></tr>${edgeRows}</table>`
    + `<h2>Loops (the waste)</h2><table><tr><th>loop</th><th>times round</th><th>rows</th><th>$ in them</th></tr>${loopRows}</table>`;
}
