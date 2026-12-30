import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import { aggregate } from "../aggregate/report.ts";
import type { TraceEvent } from "../store.ts";
import { repriceEvents } from "../store/spend/reprice.ts";
import { buildMap, processMap } from "./map.ts";
import type { DrawnEdge, EventBase, MapFilter, PrEventOptions, PullOptions, TurnOptions } from "./map.types.ts";
import type { MapModel } from "./map/across-rows.types.ts";
import { MAP_DEFINITIONS, renderMap } from "./map/page.ts";
import { LOOPS, PHASES } from "./map/phases.ts";

const ROW_REPO = "a11ign/a11ign";
const at = (iso: string): number => Date.parse(iso);
const WEEK_A = at("2026-09-21T00:00:00Z");
const WEEK_B = at("2026-09-28T00:00:00Z");
const NOW = at("2026-10-05T12:00:00Z");
const WINDOW = { from: WEEK_A, to: NOW };
const SONNET = "claude-sonnet-5-5";
/**
 * Values are compared within 1e-9: float noise is not a difference.
 * @param actual the value the page or model gave, or `null` or `undefined` for none
 * @param expected the value the test expects
 */
const near = (actual: number | null, expected: number): void => assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

const serial = { count: 0 };
const base = (kind: TraceEvent["kind"], when: string, { source, extra }: EventBase): TraceEvent => ({ id: `${kind}:${(serial.count += 1)}`, kind, source, at: at(when), session: source === "github" ? "github" : "worker", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, ...extra });
const github = (kind: TraceEvent["kind"], when: string, extra: Partial<TraceEvent>): TraceEvent => base(kind, when, { source: "github", extra });
const turn = (when: string, session: string, { cost, extra = {} }: TurnOptions): TraceEvent => base("turn", when, { source: "transcript", extra: {
  session, costUsd: cost ?? undefined, model: SONNET, tokens: { input: 1, output: 1, cacheRead: 1, cacheWrite5m: 0, cacheWrite1h: 0 }, wallClockMs: 1000, ...extra,
} });
const wake = (when: string, row: number, cause: string): TraceEvent => base("wake", when, { source: "wake-ledger", extra: { session: `worker-${row}`, row, cause, causeKey: `worker-${row}/${cause}/row-${row}`, wakeId: `wake:${serial.count}` } });
const pull = (repository: string, number: number, { row, mergedIso }: PullOptions): PullRequest => ({ repo: repository, number, createdAt: "2026-09-20T00:00:00Z", mergedAt: mergedIso, body: `Closes ${repository === ROW_REPO ? "" : `${ROW_REPO}`}#${row}` });
/**
 * The events of one pull request. `repo` is how the store keeps it: null for the primary, the short name for another.
 * @param kind the event's kind
 * @param when the event's time, as an ISO string
 * @param options the pull request and the event's other fields
 * @param options.number the pull request's number
 * @param options.repo the repository, as the store keeps it
 * @param options.extra the event's other fields
 */
const prEvent = (kind: TraceEvent["kind"], when: string, { number, repo, extra = {} }: PrEventOptions): TraceEvent => github(kind, when, { pr: number, repo, ...extra });

const PULLS: PullRequest[] = [
  pull(ROW_REPO, 1101, { row: 101, mergedIso: "2026-09-23T10:00:00Z" }), pull(ROW_REPO, 1102, { row: 102, mergedIso: "2026-09-21T15:00:00Z" }),
  pull("a11ign/agent-org", 9201, { row: 201, mergedIso: "2026-09-29T10:00:00Z" }), pull(ROW_REPO, 1202, { row: 202, mergedIso: "2026-09-30T10:00:00Z" }), pull(ROW_REPO, 1203, { row: 203, mergedIso: "2026-09-30T11:00:00Z" }),
];

/**
 * The fixture for row 101. A commit after its pull request opened is rework, not build, and a turn before the row was filed is in no node, though it counts in the row's total.
 * The reviewer's turn is keyed to the pull request, not the row.
 */
const REWORKED_ROW: TraceEvent[] = [
  github("filed", "2026-09-21T08:00:00Z", { row: 101 }), github("claimed", "2026-09-22T08:00:00Z", { row: 101, claimant: "worker-101" }),
  prEvent("head_moved", "2026-09-22T09:00:00Z", { number: 1101, repo: null }), prEvent("head_moved", "2026-09-22T10:00:00Z", { number: 1101, repo: null }), prEvent("opened", "2026-09-22T10:30:00Z", { number: 1101, repo: null }),
  prEvent("ci_run", "2026-09-22T10:31:00Z", { number: 1101, repo: null, extra: { startedAt: at("2026-09-22T10:31:00Z"), completedAt: at("2026-09-22T10:40:00Z") } }),
  prEvent("reviewed", "2026-09-22T12:00:00Z", { number: 1101, repo: null, extra: { state: "CHANGES_REQUESTED" } }), prEvent("head_moved", "2026-09-22T13:00:00Z", { number: 1101, repo: null }),
  prEvent("reviewed", "2026-09-22T14:00:00Z", { number: 1101, repo: null, extra: { state: "APPROVED" } }),
  prEvent("added_to_merge_queue", "2026-09-22T14:30:00Z", { number: 1101, repo: null }), prEvent("removed_from_merge_queue", "2026-09-22T15:00:00Z", { number: 1101, repo: null, extra: { outcome: "unmerged" } }),
  prEvent("added_to_merge_queue", "2026-09-22T16:00:00Z", { number: 1101, repo: null }), prEvent("removed_from_merge_queue", "2026-09-23T10:00:00Z", { number: 1101, repo: null, extra: { outcome: "merged" } }),
  prEvent("merged", "2026-09-23T10:00:00Z", { number: 1101, repo: null }),
  base("compaction", "2026-09-22T11:00:00Z", { source: "transcript", extra: { session: "worker-101", row: 101 } }),
  wake("2026-09-22T08:00:00Z", 101, "ready-row-unclaimed"), wake("2026-09-22T12:00:00Z", 101, "pr-review-blocked"),
  turn("2026-09-21T07:00:00Z", "worker-101", { cost: 9, extra: { row: 101 } }),
  turn("2026-09-22T08:30:00Z", "worker-101", { cost: 1, extra: { row: 101 } }), turn("2026-09-22T09:30:00Z", "worker-101", { cost: 2, extra: { row: 101 } }), turn("2026-09-22T10:15:00Z", "worker-101", { cost: 0.5, extra: { row: 101 } }),
  turn("2026-09-22T12:30:00Z", "worker-101", { cost: 4, extra: { row: 101, tokens: { input: 1000, output: 500, cacheRead: 100_000, cacheWrite5m: 0, cacheWrite1h: 0 } } }),
  turn("2026-09-22T13:30:00Z", "reviewer-1101", { cost: 0.75, extra: { pr: 1101 } }),
  turn("2026-09-22T15:30:00Z", "worker-101", { cost: null, extra: { row: 101, model: "<synthetic>" } }), turn("2026-09-22T15:45:00Z", "worker-101", { cost: 0.25, extra: { row: 101 } }),
];
const ONE_COMMIT_ROW: TraceEvent[] = [
  github("filed", "2026-09-21T09:00:00Z", { row: 102 }), github("claimed", "2026-09-21T10:00:00Z", { row: 102, claimant: "worker-102" }),
  prEvent("head_moved", "2026-09-21T11:00:00Z", { number: 1102, repo: null }), prEvent("opened", "2026-09-21T11:30:00Z", { number: 1102, repo: null }),
  prEvent("ci_run", "2026-09-21T11:31:00Z", { number: 1102, repo: null, extra: { startedAt: at("2026-09-21T11:31:00Z"), completedAt: at("2026-09-21T11:40:00Z") } }),
  prEvent("reviewed", "2026-09-21T13:00:00Z", { number: 1102, repo: null, extra: { state: "APPROVED" } }), prEvent("added_to_merge_queue", "2026-09-21T13:30:00Z", { number: 1102, repo: null }), prEvent("merged", "2026-09-21T15:00:00Z", { number: 1102, repo: null }),
  wake("2026-09-21T10:00:00Z", 102, "ready-row-unclaimed"),
  turn("2026-09-21T10:30:00Z", "worker-102", { cost: 3, extra: { row: 102 } }), turn("2026-09-21T11:15:00Z", "worker-102", { cost: 1, extra: { row: 102 } }), turn("2026-09-21T13:10:00Z", "worker-102", { cost: 2, extra: { row: 102 } }),
];
/**
 * The fixture for row 201, whose pull request is in the other repository. It has no queue entry, so its review goes to merged.
 */
const OTHER_REPO_ROW: TraceEvent[] = [
  github("filed", "2026-09-28T08:00:00Z", { row: 201 }), github("claimed", "2026-09-28T09:00:00Z", { row: 201, claimant: "worker-201" }),
  prEvent("head_moved", "2026-09-28T10:00:00Z", { number: 9201, repo: "agent-org" }), prEvent("opened", "2026-09-28T10:30:00Z", { number: 9201, repo: "agent-org" }),
  prEvent("ci_run", "2026-09-28T10:31:00Z", { number: 9201, repo: "agent-org", extra: { startedAt: at("2026-09-28T10:31:00Z"), completedAt: at("2026-09-28T10:40:00Z") } }),
  prEvent("reviewed", "2026-09-28T12:00:00Z", { number: 9201, repo: "agent-org", extra: { state: "APPROVED" } }), prEvent("merged", "2026-09-29T10:00:00Z", { number: 9201, repo: "agent-org" }),
  wake("2026-09-28T09:00:00Z", 201, "ready-row-unclaimed"), turn("2026-09-28T09:30:00Z", "worker-201", { cost: 6, extra: { row: 201 } }),
];
const FILED_ONLY_ROW: TraceEvent[] = [github("filed", "2026-09-29T08:00:00Z", { row: 202 })];
const EVENTS: TraceEvent[] = [...REWORKED_ROW, ...ONE_COMMIT_ROW, ...OTHER_REPO_ROW, ...FILED_ONLY_ROW];

/**
 * The map is handed the events REPRICED (#3638), as aggregate reprices its own: both read PRICES now, and the fixture's stored figures are not what either prints.
 * @param filter the map's filter
 * @param events the store's events, the fixture by default
 */
const model = (filter: MapFilter = {}, events: TraceEvent[] = EVENTS) => processMap({ events, pulls: PULLS, rowRepo: ROW_REPO, window: WINDOW, filter });
const page = (filter: MapFilter = {}, events: TraceEvent[] = EVENTS): string => buildMap({ events, pulls: PULLS, rowRepo: ROW_REPO, window: WINDOW, filter, generatedAt: NOW });
/**
 * The node or loop called `id`: its absence fails here, by name, and not as a property read of undefined later.
 * @param mapModel the model to search
 * @param id the node's id
 */
function node(mapModel: MapModel, id: string): MapModel["nodes"][number] {
  const found = mapModel.nodes.find((entry) => entry.id === id);
  assert.ok(found, `the model has a node ${id}`);
  return found;
}
function loop(mapModel: MapModel, id: string): MapModel["loops"][number] {
  const found = mapModel.loops.find((entry) => entry.id === id);
  assert.ok(found, `the model has a loop ${id}`);
  return found;
}
function rowOf(mapModel: MapModel, row: number): MapModel["rows"][number] {
  const found = mapModel.rows.find((entry) => entry.row === row);
  assert.ok(found, `the model has row ${row}`);
  return found;
}

const countsOf = (html: string): Record<string, number> => Object.fromEntries(drawnEdges(html).entries().map(([key, { rows }]) => [key, rows]));
/**
 * The edges the page DRAWS, read back out of the string: `from>to` -> { rows, stroke }.
 * @param html the page to read
 */
function drawnEdges(html: string): Map<string, DrawnEdge> {
  const found = html.matchAll(/<g class="edge" data-from="(\w+)" data-to="(\w+)"><title>[^<]*: (\d+) rows<\/title><(?:line|path)[^>]*stroke-width="([\d.]+)"/g).toArray();
  return new Map(found.map(([, from, to, rows, stroke]) => [`${from}>${to}`, { rows: Number(rows), stroke: Number(stroke) }]));
}

test("NODES: one per phase of the chairman's ten, the page draws them all, and boarded is drawn as NOT HELD with no step and no figure", () => {
  assert.deepEqual(PHASES.map((phase) => phase.id), ["filed", "boarded", "claimed", "build", "verify", "pr", "review", "ci", "queue", "merged"]);
  const mapModel = model();
  assert.deepEqual(mapModel.nodes.map((entry) => entry.id), PHASES.map((phase) => phase.id));
  const html = page();
  for (const phase of PHASES) assert.match(html, new RegExp(String.raw`<g class="node [\w ]+" data-phase="${phase.id}">`), `${phase.id} is drawn`);
  const boarded = node(mapModel, "boarded");
  assert.equal(boarded.held, false);
  assert.equal(boarded.rows, 0, "no row is counted in a phase the store has no event for");
  assert.ok(drawnEdges(html).keys().every((key) => !key.split(">").includes("boarded")), "and no edge touches it");
  assert.match(html, /<g class="node unheld" data-phase="boarded">[\s\S]*?not held/);
  assert.ok(MAP_DEFINITIONS.some((line) => /boarded is NOT HELD/.test(line)), "and the definitions say so");
});

test("EDGES: one per observed step with the number of ROWS that took it, parsed back out of the page; the width follows the count", () => {
  const html = page();
  assert.deepEqual(countsOf(html), {
    "filed>claimed": 3, "claimed>build": 3, "build>verify": 3, "verify>pr": 3, "pr>ci": 3, "ci>review": 3, "review>queue": 2, "queue>merged": 2, "review>merged": 1, "filed>merged": 1,
  });
  const edges = drawnEdges(html);
  assert.ok(present(edges.get("filed>claimed"), "the drawn edge from filed to claimed").stroke > present(edges.get("review>queue"), "the drawn edge from review to queue").stroke, "3 rows is wider than 2");
  assert.ok(present(edges.get("review>queue"), "the drawn edge from review to queue").stroke > present(edges.get("review>merged"), "the drawn edge from review to merged").stroke, "2 rows is wider than 1");
  assert.deepEqual(model().edges.map((edge) => `${edge.from}>${edge.to}`).toSorted((a, b) => a.localeCompare(b)), Object.keys(countsOf(html)).toSorted((a, b) => a.localeCompare(b)), "the model and the page agree");
});

test("STEPS: a row's steps are in the order of their times, build is the first commit and verify the last before the pull request opened, a later commit is neither", () => {
  const mapModel = model();
  assert.equal(rowOf(mapModel, 101).steps, 9, "filed claimed build verify pr ci review queue merged: the rework commit after opening adds no step");
  assert.equal(rowOf(mapModel, 102).steps, 9, "one commit is both the first and the last: build and verify tie and both are entered");
  assert.equal(rowOf(mapModel, 201).steps, 8);
  assert.equal(rowOf(mapModel, 202).steps, 2);
  assert.equal(rowOf(mapModel, 203).steps, 1, "a row with only its merge has one step");
  assert.equal(model().unread, 1, "and only row 203 is counted as having no GitHub events beyond its merge");
});

test("NODE FIGURES: the median wait and the median dollars are nearest-rank over the rows in the phase, and a floor is marked", () => {
  const mapModel = model();
  assert.equal(node(mapModel, "claimed").medianWaitMs, 60 * 60 * 1000 * 1);
  near(node(mapModel, "claimed").medianDollars, 3);
  assert.equal(node(mapModel, "review").rows, 3);
  near(node(mapModel, "review").medianDollars, 2);
  assert.equal(node(mapModel, "queue").rows, 2);
  near(node(mapModel, "queue").medianDollars, 0);
  assert.equal(node(mapModel, "queue").floor, true);
  assert.equal(node(mapModel, "merged").medianWaitMs, null, "the end has no wait");
  assert.match(page(), /wait 1\.0h/);
  near(rowOf(model(), 101).totalDollars, 17.5);
});

test("A ROW WITH NO TURN IN THE STORE has no dollars, never 0: its node figure is n/a and its loops are counted and not priced", () => {
  const events = EVENTS.filter((event) => event.kind !== "turn");
  const mapModel = model({}, events);
  assert.equal(node(mapModel, "claimed").medianDollars, null);
  assert.match(page({}, events), /<td>claimed<\/td><td>3<\/td><td>[^<]*<\/td><td>n\/a<\/td><td>0<\/td>/);
  assert.equal(rowOf(mapModel, 101).totalDollars, null);
  assert.equal(loop(mapModel, "review").count, 1, "the loop is still counted");
  assert.equal(loop(mapModel, "review").priced, 0);
  assert.match(page({}, events), /<td class="loop-row">review -&gt; rework -&gt; review<\/td><td>1<\/td><td>1<\/td><td>n\/a<\/td>/);
});

test("LOOPS: the loops are review, queue and compaction, in that order, and the wakes beside compaction are four", () => {
  const mapModel = model();
  assert.deepEqual(LOOPS.map((entry) => entry.id), ["review", "queue", "compaction"]);
  assert.equal(mapModel.wakes, 4, "wake, beside compaction: the wakes on the rows (101 has two, 102 and 201 one each)");
});

/**
 * The loops' figures. A review loop's dollars are the row's turns from its first review to its second, with the reviewer's turn: 4.0 + 0.75.
 * A queue loop's turns between the eject and the re-entry are 0.25 and one unpriced turn, so 0.25 is a floor.
 * A compaction is priced at the INPUT side of the next turn of its own session (1000 input at $2/M + 100000 cache read at $0.10/M = 0.002 + 0.01), not at that turn's full cost.
 */
const LOOP_FIGURES = [
  { name: "review: one trip round, 4.75 with the reviewer's 0.75", id: "review", dollars: 4.75 },
  { name: "queue: one trip, 0.25 and a floor", id: "queue", dollars: 0.25, floor: true },
  { name: "compaction: one, priced at the next turn's input, 0.012", id: "compaction", dollars: 0.012 },
];

testEach("LOOPS: review -> rework -> review, queue -> eject -> queue and wake -> compaction are counted with their dollars", LOOP_FIGURES, (testCase) => {
  const mapModel = model();
  assert.equal(loop(mapModel, testCase.id).count, 1);
  near(loop(mapModel, testCase.id).dollars, testCase.dollars);
  if (testCase.floor) assert.equal(loop(mapModel, testCase.id).floor, true);
});

test("LOOPS: a compaction is priced at the session's own next turn, never a subagent's (sidechain) turn between", () => {
  const subagent = turn("2026-09-22T11:30:00Z", "worker-101", { cost: 1, extra: { row: 101, sidechain: true, tokens: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } } });
  const mapModel = model({}, [...EVENTS, subagent]);
  assert.equal(loop(mapModel, "compaction").count, 1);
  near(loop(mapModel, "compaction").dollars, 0.012);
  assert.equal(loop(mapModel, "compaction").floor, false);
  near(loop(model({}, [...EVENTS, { ...subagent, sidechain: false }]), "compaction").dollars, 2);
});

/**
 * The loops drawn red: every loop with a count is a `.loop` group, and the stylesheet paints `.loop` in the red that the red arrowhead uses and the ordinary edges do not.
 * @param html the page to check
 */
function assertLoopsRed(html: string): void {
  const groups = html.matchAll(/<g class="(loop)" data-loop="(\w+)" data-count="(\d+)">/g).toArray();
  assert.deepEqual(groups.map((group) => group[2]).toSorted((a, b) => a.localeCompare(b)), ["compaction", "queue", "review"], "every loop is drawn as a loop");
  const painted = /\.loop line \{ stroke: (#[0-9a-f]{6});/.exec(html)?.[1];
  const ordinary = /\.edge line, \.edge path \{ stroke: (#[0-9a-f]{6});/.exec(html)?.[1];
  const arrow = /<marker id="arrow-red"[^>]*><path[^>]*fill="(#[0-9a-f]{6})"/.exec(html)?.[1];
  assert.ok(painted && painted === arrow, `the loop colour is the red arrowhead's (${painted} vs ${arrow})`);
  assert.notEqual(painted, ordinary, "and not the ordinary edge colour");
  assert.match(String(painted), /^#(?:[b-f][0-9a-f]){1}[0-5][0-9a-f][0-5][0-9a-f]$/, "and it is a red: the red channel dominates");
  assert.deepEqual(groups.map((group) => [group[2], Number(group[3])]).toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))), [["compaction", 1], ["queue", 1], ["review", 1]], "with their counts on the group");
}

test("LOOPS ARE RED: the page paints every loop red with its count and dollars; a map that draws a loop in the ordinary colour is RED (positive control)", () => {
  const html = page();
  assertLoopsRed(html);
  assert.match(html, /<td class="loop-row">review -&gt; rework -&gt; review<\/td><td>1<\/td><td>1<\/td><td>\$4\.75<\/td>/);
  assert.match(html, /<td class="loop-row">queue -&gt; eject -&gt; queue<\/td><td>1<\/td><td>1<\/td><td>&gt;= \$0\.25<\/td>/);
  assert.match(html, /<text[^>]*>1× \$4\.75<\/text>/, "the loop's count and dollars are on the drawing too, not only in the table");
  const ordinary = html.replace(/\.loop line \{ stroke: #b3261e;/, ".loop line { stroke: #555555;");
  assert.notEqual(ordinary, html, "the mutation changed the page");
  assert.throws(() => assertLoopsRed(ordinary), /the loop colour is the red arrowhead's/);
  assert.throws(() => assertLoopsRed(html.replace(/ class="loop" data-loop="review"/, ' class="edge" data-loop="review"')), /every loop is drawn as a loop/);
});

test("FILTERS: each one changes the counts, and the page says which is on", () => {
  const all = model();
  assert.equal(all.rows.length, 5);
  const byRepository = model({ repo: "agent-org" });
  assert.deepEqual(byRepository.rows.map((row) => row.row), [201], "--repo is the repository of the pull request that merged the row (the short name or the full one)");
  assert.deepEqual(model({ repo: "a11ign/agent-org" }).rows.map((row) => row.row), [201]);
  assert.deepEqual(countsOf(page({ repo: "agent-org" })), { "filed>claimed": 1, "claimed>build": 1, "build>verify": 1, "verify>pr": 1, "pr>ci": 1, "ci>review": 1, "review>merged": 1 });
  const weekA = model({ week: WEEK_A });
  assert.deepEqual(weekA.rows.map((row) => row.row).toSorted((a, b) => a - b), [101, 102]);
  assert.equal(countsOf(page({ week: WEEK_A }))["filed>claimed"], 2);
  assert.equal(countsOf(page({ week: WEEK_B }))["filed>claimed"], 1);
  assert.equal(loop(weekA, "review").count, 1);
  assert.equal(loop(model({ week: WEEK_B }), "review").count, 0, "week B holds no review loop, so before and after can differ");
  assert.deepEqual(model({ cause: "pr-review-blocked" }).rows.map((row) => row.row), [101], "--cause keeps the rows woken by it");
  assert.deepEqual(model({ cause: "ready-row-unclaimed" }).rows.map((row) => row.row).toSorted((a, b) => a - b), [101, 102, 201]);
  assert.deepEqual(model({ cause: "no-such-cause" }).rows, []);
  assert.match(page({ repo: "agent-org", week: WEEK_B, cause: "ready-row-unclaimed" }), /Filter: repo agent-org, week of 2026-09-28, cause ready-row-unclaimed\./);
  assert.match(page(), /Filter: none \(every merged row in the window\)/);
  assert.match(page(), /repos [^;]*a11ign\/agent-org \(1\)[^;]*; weeks 2026-09-21 \(2\), 2026-09-28 \(3\); causes of a wake pr-review-blocked \(1\), ready-row-unclaimed \(3\)/, "the page lists what can be asked for");
});

/**
 * Nothing the page loads or follows: no URL, no external script, stylesheet, image or link.
 * @param html the page to check
 */
function assertSelfContained(html: string): void {
  assert.doesNotMatch(html, /https?:\/\//i, "no URL");
  assert.doesNotMatch(html, /\/\/[a-z0-9.-]+\.[a-z]{2,}/i, "no protocol-relative URL");
  assert.doesNotMatch(html, /<script/i, "no script at all");
  assert.doesNotMatch(html, /<link\b/i, "no stylesheet link");
  assert.doesNotMatch(html, /\s(?:src|href)=/i, "no src or href");
  assert.doesNotMatch(html, /@import|url\((?!#)/i, "no CSS fetch (a `url(#marker)` is a reference inside the document, not a fetch)");
}

test("SELF-CONTAINED: no external URL and no `<script src>`; and the check sees one when there is one (positive control)", () => {
  const html = page();
  assertSelfContained(html);
  assert.match(html, /^<!doctype html>\n<html lang="en">/);
  assert.equal((html.match(/<html/g) ?? []).length, 1, "one document");
  assert.throws(() => assertSelfContained(html.replace("</main>", '<script src="https://cdn.example.com/mermaid.js"></script></main>')), /no URL/);
  assert.throws(() => assertSelfContained(html.replace("</main>", '<script src="/local.js"></script></main>')), /no script at all/);
  assert.throws(() => assertSelfContained(html.replace("</style>", "</style><link rel=stylesheet>")), /no stylesheet link/);
  assert.throws(() => assertSelfContained(html.replace(".note {", ".note { background: url(data:image/png;base64,AAAA);")), /no CSS fetch/);
  assert.match(html, /marker-end="url\(#arrow\)"/, "the in-document marker reference the check lets through is really in the page");
});

test("CAUSES: a wake with no cause is not offered as a cause to filter by, and a row woken twice by one cause counts once", () => {
  const events = [...EVENTS, base("wake", "2026-09-22T09:00:00Z", { source: "wake-ledger", extra: { session: "worker-102", row: 102, cause: null, wakeId: "w-null" } }), wake("2026-09-21T12:00:00Z", 102, "ready-row-unclaimed")];
  const causes = model({}, events).population.causes;
  assert.deepEqual(causes, [{ value: "pr-review-blocked", rows: 1 }, { value: "ready-row-unclaimed", rows: 3 }]);
  assert.doesNotMatch(page({}, events), /null \(/);
});

test("ESCAPING: a cause or repository name from the store is text on the page, never markup", () => {
  const hostile = '<img src=x onerror="alert(1)">&';
  const events = [...EVENTS, wake("2026-09-22T09:00:00Z", 102, hostile)];
  const html = page({ cause: hostile }, events);
  assert.ok(!html.includes("<img"), "no element made of a cause");
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;"), "it is on the page, as text");
  assert.doesNotMatch(html, /<[a-z]+[^>]*\sonerror=/i, "and no element carries a handler");
});

const ACCESSIBLE_MARKUP = [
  { name: "the picture is named and described by its title and description", pattern: /<svg role="img" aria-labelledby="map-title map-desc"/ },
  { name: "the title", pattern: /<title id="map-title">Across-rows process map<\/title>/ },
  { name: "the description", pattern: /<desc id="map-desc">Process map of 5 merged rows: 10 steps between phases/ },
  { name: "the phases table", pattern: /<h2>Phases<\/h2><table>/ },
  { name: "the steps table", pattern: /<h2>Steps between phases<\/h2><table>/ },
  { name: "the loops table", pattern: /<h2>Loops \(the waste\)<\/h2><table>/ },
  { name: "the boarded row", pattern: /<td>boarded<\/td><td colspan="4">not held/ },
  { name: "the filed review row", pattern: /<td>review<\/td><td>filed<\/td>|<td>filed<\/td><td>claimed<\/td><td>3<\/td>/ },
];

testEach("ACCESSIBLE: the picture has a name and a description, and everything it shows is also in a table", ACCESSIBLE_MARKUP, (c) => {
  assert.match(page(), c.pattern);
});

test("AN EMPTY WINDOW is a page, not a crash: no rows, every figure n/a, and it says so", () => {
  const html = buildMap({ events: [], pulls: [], rowRepo: ROW_REPO, window: WINDOW, filter: {}, generatedAt: NOW });
  assert.match(html, /0 merged rows \(of 0 merged in the window\)/);
  assert.equal(drawnEdges(html).size, 0);
  assert.ok(processMap({ events: [], pulls: [], rowRepo: ROW_REPO, window: WINDOW }).nodes.every((entry) => entry.medianDollars === null && entry.rows === 0));
  assertSelfContained(html);
});

/**
 * The dollars to six places, so that float noise is not a difference; null for none.
 * @param dollars the dollars, or none
 */
const micro = (dollars: number | null): number | null => (dollars === null ? null : Number(dollars.toFixed(6)));

test("THE SAME MODEL PRINTS THE SAME PAGE: no clock is read inside, and a row's dollars here are aggregate's dollars for it", () => {
  assert.equal(renderMap(model(), { generatedAt: NOW }), renderMap(model(), { generatedAt: NOW }));
  const report = aggregate({ events: EVENTS, pulls: PULLS, rowRepo: ROW_REPO, now: NOW, since: WEEK_A, held: { from: WEEK_A, basis: "fixture" } });
  const theirs = new Map(report.weeks.flatMap((week) => week.rows).map((row) => [row.row, row.dollars] as const));
  const repriced = model({}, repriceEvents(EVENTS)).rows;
  for (const row of repriced) {
    assert.equal(micro(row.totalDollars), micro(theirs.get(row.row) ?? null), `row ${row.row}: the map's placement of turns is aggregate's`);
  }
  assert.equal(theirs.size, 5, "the same five rows");
});
