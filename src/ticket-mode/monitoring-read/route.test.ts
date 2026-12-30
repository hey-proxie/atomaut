/** HEY-592: the board's read of the monitoring store, on the store's own host and through the read door of the other one. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ago, figureStore, jsonLines, logStore, NOW, rig, standIn } from "../../monitoring/read-door/door.test.support.ts";
import type { Asked, Reply, StoredLine, StoredMetric } from "../../monitoring/read-door/door.test.types.ts";
import { lineWith, MADE_UP_SECRETS, ORDINARY_LINES } from "../../monitoring/secrets.test.support.ts";
import { errorsRoute } from "../board-routes/errors-route.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";
import { errorsText } from "../failure-alerts/errors.ts";
import { mcpDependenciesOf } from "../server/route-dependencies.ts";
import type { Answered, Board, Boards } from "./route.test.types.ts";
import { scrubbed, scrubbedErrors } from "./scrub.ts";

const HOUR = 3_600_000;
const SINCE = String(NOW - HOUR);
const SECRETS = Object.entries(MADE_UP_SECRETS).map(([name, secret]) => lineWith(name, secret));
const LEAK = lineWith("github-token", MADE_UP_SECRETS["github-token"] ?? "");

const lines = (board: Board, parameters: Record<string, string> = {}) => ask(board, "/api/monitoring/read", { kind: "lines", since: SINCE, ...parameters });
const figures = (board: Board, parameters: Record<string, string> = {}) => ask(board, "/api/monitoring/read", { kind: "figures", since: SINCE, query: "up", ...parameters });
const errors = (board: Board) => ask(board, "/api/monitoring/errors", { since: SINCE });

async function ask(board: Board, path: string, parameters: Record<string, string>): Promise<Answered> {
  const dependencies = { now: () => NOW, ...board } as unknown as Parameters<typeof mcpRoutes>[0];
  const answer = await mcpRoutes(dependencies, { method: "GET", path, body: {}, query: new URLSearchParams(parameters) });
  const [status, body] = answer ?? [0, {}];
  return { status, body: body as Answered["body"] };
}

/** A search of `board` for the start of a token. */
const search = (board: Board) => lines(board, { match: "ghp" });
const stored = (texts: readonly string[]): StoredLine[] => texts.map((text, index) => ({ time: ago(1000 + index), text }));
const numbered = (count: number): StoredLine[] => stored(Array.from({ length: count }, (_, index) => `line ${index}`));
const series = (count: number, points: number): StoredMetric[] => Array.from({ length: count }, (_, index) => ({ metric: { n: String(index) }, values: Array.from({ length: points }, (__, at) => [at, "1"]) }));
const sorted = (texts: readonly string[] = []): string[] => texts.toSorted((one, two) => one.localeCompare(two));

/** A log store with one failed unit and one repeated error, told apart by the query among the `fields`. */
function failures({ fields }: Asked) {
  const isUnits = fields.get("query")?.startsWith("event:") === true;
  const failed = { host: "agents", unit: "a.service", failed: "2", restarts: "1", last: ago(1000) };
  const repeated = { host: "agents", unit: "b.service", kind: "it broke", total: "7", example: "it broke" };
  return { text: jsonLines([isUnits ? failed : repeated]) };
}

test("HEY-592: the errors over the door are the errors a board that reads the store gives for the same window", async () => {
  const boards = await bothBoards(failures);
  const there = await errors(boards.door);
  const here = await errors(boards.direct);
  assert.equal(here.status, 200);
  assert.deepEqual(there, here);
  const failedUnit = { host: "agents", unit: "a.service", failed: 2, restarts: 1, last: ago(1000) };
  const repeated = { host: "agents", unit: "b.service", kind: "it broke", total: 7, example: "it broke" };
  assert.deepEqual(here.body, { since: NOW - HOUR, failedUnits: [failedUnit], errors: [repeated] });
});

test("HEY-592: the host and unit of an errors ask reach the door", async () => {
  const through = await rig({ logs: failures });
  await ask({ monitoringMetrics: through.url }, "/api/monitoring/errors", { since: SINCE, host: "agents", unit: "a.service" });
  const asked = through.logs.map(({ fields }) => fields.get("query") ?? "").join(" ");
  assert.match(asked, /host:="agents"/);
  assert.match(asked, /a\.service/);
});

test("HEY-592: a long example is cut and said once over the door, as on the store's own board", async () => {
  const long = stored(["x ".repeat(750)]);
  const boards = await bothBoards(logStore(long));
  const there = await errors(boards.door);
  assert.deepEqual(there, await errors(boards.direct));
  assert.deepEqual(there.body.cut, ["1 line(s) were cut to 1000 characters"]);
});

/** What each board says of `count` stored lines read with a limit of 500: how many it gives, and what it cut. */
async function limited(count: number): Promise<unknown[]> {
  const boards = await bothBoards(logStore(numbered(count)));
  const answers = await Promise.all([boards.direct, boards.door].map((board) => lines(board, { limit: "500" })));
  return answers.map(({ body }) => [body.lines?.length, body.cut]);
}

/** A board that reads the stores itself (`logs` and `figureReply`), and one that reads the same stores through the door. */
async function bothBoards(logs: Reply, figureReply: Reply = figureStore([])): Promise<Boards> {
  const [logStandIn, metricStandIn, through] = await Promise.all([standIn(logs), standIn(figureReply), rig({ logs, metrics: figureReply })]);
  return { direct: { monitoringLogs: logStandIn.url, monitoringMetrics: metricStandIn.url }, door: { monitoringMetrics: through.url } };
}

test("HEY-592: 501 lines over a limit of 500 give 500 and say so, and exactly 500 say nothing, on both boards", async () => {
  const over = [500, ["more than 500 lines matched: the newest 500 are kept"]];
  assert.deepEqual(await limited(501), [over, over]);
  assert.deepEqual(await limited(500), [[500, []], [500, []]]);
});

test("HEY-592: a long line, too many series and too many points are cut and said, on both boards", async () => {
  const logs = logStore(stored(["x ".repeat(750)]));
  const boards = await bothBoards(logs, figureStore(series(51, 201)));
  for (const board of [boards.direct, boards.door]) await assertCut(board);
});

async function assertCut(board: Board): Promise<void> {
  const [logged, figured] = await Promise.all([lines(board), figures(board)]);
  assert.deepEqual(logged.body.cut, ["1 line(s) were cut to 1000 characters"]);
  assert.equal(figured.body.series?.length, 50);
  assert.deepEqual(figured.body.cut, ["51 series matched: the first 50 are kept", "50 series were cut to their newest 200 points"]);
}

test("HEY-592: an answer over 256 KB keeps whole rows and says so, on both boards", async () => {
  const long = Array.from({ length: 400 }, () => "y ".repeat(500));
  const boards = await bothBoards(logStore(stored(long)));
  for (const board of [boards.direct, boards.door]) await assertFitted(board);
});

async function assertFitted(board: Board): Promise<void> {
  const { body } = await lines(board, { limit: "400" });
  assert.ok((body.lines?.length ?? 0) < 400);
  assert.match(body.cut?.join(" ") ?? "", /one answer holds 256 KB/);
}

test("HEY-592: no made-up secret comes out in a line, an error's example or a series label of either board, and hidden counts it", async () => {
  const labelled = [...SECRETS, "ordinary"].map((note) => ({ metric: { note }, values: [] }));
  const boards = await bothBoards(logStore(stored([...SECRETS, ...ORDINARY_LINES])), figureStore(labelled));
  for (const board of [boards.direct, boards.door]) await assertScrubbed(board);
});

async function assertScrubbed(board: Board): Promise<void> {
  const [logged, failed, figured] = await Promise.all([lines(board, { limit: "500" }), errors(board), figures(board)]);
  assert.deepEqual(sorted(logged.body.lines?.map(({ text }) => text)), sorted(ORDINARY_LINES));
  assert.deepEqual(sorted(failed.body.errors?.map(({ example }) => example)), sorted(ORDINARY_LINES));
  assert.deepEqual([logged.body.hidden, failed.body.hidden], [SECRETS.length, SECRETS.length]);
  assert.deepEqual(figured.body.series?.map(({ labels }) => labels["note"]), ["ordinary"]);
}

const row = (text: string) => ({ time: ago(1), host: "agents", unit: "a.service", level: "info", text });

/** A door that hides nothing itself: what it answers, by the `path` asked, holds a secret. */
function leaking({ path }: Asked) {
  if (!path.startsWith("/read/v1/")) return { text: JSON.stringify({ door: 1 }) };
  const query = new URLSearchParams(path.slice(path.indexOf("?")));
  const count = query.has("match") ? {} : { hidden: 3 };
  const logged = { since: 1, until: 2, lines: [row(LEAK), row("ordinary")], ...count, cut: [] };
  const figured = { since: 1, until: 2, step: 60, series: [{ labels: { note: LEAK }, points: [] }], cut: [] };
  return { text: JSON.stringify(query.has("query") ? figured : logged) };
}

test("HEY-592: the board passes a door's answer through the patterns once more, and counts no hidden line where the door says no count", async () => {
  const door = await standIn(leaking);
  const board = { monitoringMetrics: door.url };
  const [counted, searched, figured] = await Promise.all([lines(board), lines(board, { match: "a" }), figures(board)]);
  assert.deepEqual([counted.body.lines, counted.body.hidden], [[row("ordinary")], 4]);
  assert.deepEqual(searched.body.lines, [row("ordinary")]);
  assert.equal("hidden" in searched.body, false);
  assert.deepEqual(figured.body.series, []);
});

test("HEY-592: a search by text answers the same on each board whether a hidden line holds the text or none does", async () => {
  const withHidden = logStore(stored(["a ghp line", LEAK]));
  const without = logStore(stored(["a ghp line"]));
  const holds = await bothBoards(withHidden);
  const holdsNone = await bothBoards(without);
  const holding = await Promise.all([search(holds.direct), search(holds.door)]);
  const holdingNone = await Promise.all([search(holdsNone.direct), search(holdsNone.door)]);
  assert.deepEqual(holding, holdingNone);
});

test("HEY-592: only the read's own parameters are passed to the door", async () => {
  const through = await rig();
  await lines({ monitoringMetrics: through.url }, { host: "agents", level: "error", query: "up", extra: "1" });
  const asked = through.logs.map(({ fields }) => fields.get("query") ?? "");
  assert.match(asked.join(" "), /host:="agents" level:="error"/);
  assert.equal(through.metrics.length, 0);
});

test("HEY-592: the door's refusal and a store's are passed on with their status", async () => {
  const boards = await bothBoards(logStore([]));
  for (const board of [boards.direct, boards.door]) await assertRefused(board);
});

async function assertRefused(board: Board): Promise<void> {
  const [level, label, since] = await Promise.all([lines(board, { level: "debug" }), figures(board, { query: "label_replace(up)" }), lines(board, { since: "soon" })]);
  assert.deepEqual(level, { status: 400, body: { error: "level is info, warn or error" } });
  assert.deepEqual([label.status, since.status], [400, 400]);
}

test("HEY-592: a kind the route does not have is a 400, a board with no store a 404, and one with logs alone has no figures", async () => {
  const [raw, none, unfigured] = await Promise.all([ask({ monitoringMetrics: "http://127.0.0.1:1" }, "/api/monitoring/read", { kind: "raw" }), ask({}, "/api/monitoring/read", { kind: "lines" }),
    figures({ monitoringLogs: "http://127.0.0.1:1" })]);
  assert.deepEqual([raw.status, none.status, unfigured.status], [400, 404, 404]);
  assert.match(unfigured.body.error ?? "", /no figure store/);
});

test("HEY-592: only GET on its own path is the read's, and only the errors path is the errors'", async () => {
  const dependencies = { now: () => NOW } as unknown as Parameters<typeof mcpRoutes>[0];
  const query = new URLSearchParams({ kind: "lines" });
  assert.equal(await mcpRoutes(dependencies, { method: "POST", path: "/api/monitoring/read", body: {}, query }), undefined);
  assert.equal(await errorsRoute({ now: () => NOW }, { method: "GET", path: "/api/monitoring/read", query }), undefined);
});

test("HEY-592: the errors text says what was hidden and what was cut", () => {
  const text = errorsText({ since: 0, failedUnits: [], errors: [], hidden: 2, cut: ["1 line(s) were cut to 1000 characters"] });
  assert.deepEqual(text.split("\n").slice(1), ["Hidden: 2 row(s) that look like they hold a secret.", "Cut: 1 line(s) were cut to 1000 characters."]);
});

test("HEY-592: a board's metrics address reaches its routes, so that a shipper's board asks the door", () => {
  const settings = { monitoring: { logs: null, metrics: "http://127.0.0.1:1" }, clones: {}, uiPort: 1, providers: { blocks: { reviewer: { enabled: false } } } };
  const board = { deps: { settings }, pool: {}, settings: { stateDir: "/nowhere" }, paths: {}, store: { get: () => ({}) }, now: Date.now };
  const dependencies = mcpDependenciesOf(board as unknown as Parameters<typeof mcpDependenciesOf>[0]);
  assert.deepEqual([dependencies.monitoringMetrics, dependencies.monitoringLogs], ["http://127.0.0.1:1", undefined]);
});

/** A stored line too long to judge, that holds no secret. */
const TOO_LONG = `ghp ${"z ".repeat(33_000)}`;

test("HEY-598: a stored line too long to judge is shown by neither board, and counted only where hidden lines are", async () => {
  const boards = await bothBoards(logStore(stored([TOO_LONG, "a ghp line"])));
  for (const board of [boards.direct, boards.door]) await assertLeftOut(board);
});

async function assertLeftOut(board: Board): Promise<void> {
  const [logged, searched, failed] = await Promise.all([lines(board), search(board), errors(board)]);
  assert.deepEqual([logged.body.lines?.map(({ text }) => text), logged.body.hidden], [["a ghp line"], 1]);
  assert.deepEqual([searched.body.lines?.map(({ text }) => text), "hidden" in searched.body], [["a ghp line"], false]);
  assert.deepEqual([failed.body.errors?.map(({ example }) => example), failed.body.hidden], [["a ghp line"], 1]);
}

/** How many turns of the event loop run while `work` is done. */
async function turnsDuring(work: () => Promise<unknown>): Promise<number> {
  let turns = 0;
  let isDone = false;
  const tick = () => {
    turns += 1;
    if (!isDone) setImmediate(tick);
  };
  setImmediate(tick);
  await work();
  isDone = true;
  return turns;
}

test("HEY-598: the board gives its thread back between slices of the lines and errors it checks once more", async () => {
  const long = Array.from({ length: 40 }, () => "y ".repeat(15_000));
  const rows = long.map((text) => ({ time: ago(1), text }));
  const failed = long.map((example) => ({ host: "agents", unit: "a.service", kind: "k", total: 1, example }));
  assert.ok((await turnsDuring(() => scrubbed({ lines: rows }))) >= 20);
  assert.ok((await turnsDuring(() => scrubbedErrors({ since: 0, failedUnits: [], errors: failed }))) >= 20);
});
