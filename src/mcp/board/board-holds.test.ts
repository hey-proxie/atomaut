// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory; nothing is run and no network is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.types.ts";
import { NO_START_MS } from "../../ticket-mode/watchdog.ts";
import type { BoardClient } from "./board-client.types.ts";
import { A11_231, A11_232, healthOf, MINUTE, NOW, queueOf } from "./board-cases.test.support.ts";
import { fakeBoard } from "./fake-board.test.support.ts";
import type { Routes } from "./fake-board.test.support.types.ts";
import { readTools } from "../read-tools.ts";
import { fieldOf } from "../field-of.test.support.ts";
import type { AttentionItems } from "./board-holds.test.types.ts";

const queuedRun = (key: string): ViewEntry => ({ ticket: { key, url: `https://linear.app/a11ign/issue/${key}/x`, branch: `admin/${key.toLowerCase()}-x` }, phase: "queued", queuedAt: NOW - 30 * MINUTE });
const runningRun = (key: string): ViewEntry => ({ ...queuedRun(key), phase: "running", startedAt: NOW - 40 * MINUTE });

/** The board of 2026-12-04 at about 20:58Z: ten slots, five running, four queued. */
const QUEUED_KEYS = ["A11-601", "A11-602", "A11-603", "A11-604"];
const BOARD: readonly ViewEntry[] = [...["A11-501", "A11-502", "A11-503", "A11-504", "A11-505"].map(runningRun), ...QUEUED_KEYS.map(queuedRun)];
const LOAD_HOLD = "4 queued, and the host's load is past its 16 cores";
/** The three holds a pass of the board makes on purpose (A11-472), as `deliberateHold` words them. */
const DELIBERATE_HOLDS = [LOAD_HOLD, "4 queued, and the queue is paused", "4 queued, and the Claude allowance is spent until 2026-12-04T23:00:00.000Z"];

const toolOf = (name: string, board: BoardClient) => {
  const tool = readTools({ board, now: () => NOW }).find((each) => each.name === name);
  assert.ok(tool, name);
  return tool;
};

/** The routes of a board with `entries` on ten slots, answering `health`. */
const routesOf = (entries: readonly ViewEntry[], health: ReturnType<typeof healthOf>): Routes => ({
  "GET /api/queue": queueOf(entries, { max: 10 }), "GET /api/config": { version: "v0.364.2", max: 10 }, "GET /api/health": health, "GET /api/session-asks": { at: NOW, asks: [] }, "GET /api/board-signals": { at: NOW, signals: [] }, "GET /api/filings?state=held": { at: NOW, state: "held", groups: [] },
});

/**
 * The text of the `name` tool over the board that `routes` make up.
 * @param name the tool's name
 * @param routes the board's routes
 */
const textOf = (name: string, routes: Routes): Promise<string> => fieldOf(toolOf(name, fakeBoard(routes)).call({}), "text");

const statusOf = (entries: readonly ViewEntry[], health: ReturnType<typeof healthOf>): Promise<string> => textOf("board_status", routesOf(entries, health));
const attentionOf = (entries: readonly ViewEntry[], health: ReturnType<typeof healthOf>): Promise<string> => textOf("needs_attention", routesOf(entries, health));

/** The line of `text` for each queued run. */
/** The lines of the answer that `call` is still making. */
async function linesOf(call: Promise<string>): Promise<string[]> {
  const text = await call;
  return text.split("\n");
}

const queuedLines = (text: string): string[] => text.split("\n").filter((line) => QUEUED_KEYS.some((key) => line.startsWith(`  ${key}:`)));
const occurrences = (text: string, part: string): number => text.split(part).length - 1;

testEach("board_status prints a board-wide hold once, on a Holding line with how long it has stood, and each queued line points to it", DELIBERATE_HOLDS.map((holding) => ({ name: holding, holding })), async ({ holding }) => {
  const text = await statusOf(BOARD, healthOf({ freeSlots: 5, startable: 0, holding, holdingForMs: 12 * MINUTE }));
  assert.equal(occurrences(text, holding), 1, text);
  assert.ok(text.split("\n").includes(`Holding: ${holding} (for 12 min)`), text);
  assert.deepEqual(queuedLines(text), QUEUED_KEYS.map((key) => `  ${key}: held by the board (see Holding)`));
  assert.ok(!text.includes("waits for a free slot"), "five slots are free");
});

test("the Holding line follows the Runs line, which no longer carries the hold, and says no duration when an older board serves none", async () => {
  const lines = await linesOf(statusOf(BOARD, healthOf({ freeSlots: 5, startable: 0, holding: LOAD_HOLD })));
  const runs = lines.findIndex((line) => line.startsWith("Runs:"));
  assert.deepEqual(lines.slice(runs, runs + 2), ["Runs: 5 running, 4 queued (0 startable)", `Holding: ${LOAD_HOLD}`]);
});

test("with no hold and no slot free, each queued line says it waits for a free slot", async () => {
  const text = await statusOf(BOARD, healthOf({ freeSlots: 0, startable: 0 }));
  assert.ok(!text.includes("Holding:"), text);
  assert.deepEqual(queuedLines(text), QUEUED_KEYS.map((key) => `  ${key}: waits for a free slot`));
});

test("with no hold and slots free, no queued line says it waits for a free slot: each waits for the board's next pass", async () => {
  const text = await statusOf(BOARD, healthOf({ freeSlots: 2, startable: 4 }));
  assert.ok(!text.includes("waits for a free slot"), text);
  assert.deepEqual(queuedLines(text), QUEUED_KEYS.map((key) => `  ${key}: waits for the board's next pass`));
});

test("with no health figures, the free slots are the queue's own and a full queue still says it waits for a free slot", async () => {
  const full: ViewEntry[] = [...Array.from({ length: 10 }, (_, n) => runningRun(`A11-7${String(n).padStart(2, "0")}`)), queuedRun("A11-601")];
  const routes = { ...routesOf(full, healthOf({})), "GET /api/health": undefined };
  const { text } = await toolOf("board_status", fakeBoard(routes)).call({});
  assert.match(text, /\n {2}A11-601: waits for a free slot$/);
});

test("a queued run with a blocker still open keeps its wait note under a hold: the note outlasts the hold", async () => {
  const text = await statusOf([A11_231, A11_232], healthOf({ freeSlots: 5, startable: 0, holding: "1 queued, and the host's load is past its 16 cores", holdingForMs: 3 * MINUTE }));
  assert.match(text, /\n {2}A11-232: Waits on A11-231, which crashed$/);
});

test("needs_attention lists a board-wide hold that has stood past the watchdog's no-start window, with its reason and since when", async () => {
  const health = healthOf({ freeSlots: 5, startable: 0, holding: LOAD_HOLD, holdingForMs: NO_START_MS + MINUTE, sinceLastStartMs: 40 * MINUTE });
  const lines = await linesOf(attentionOf(BOARD, health));
  assert.deepEqual(lines, ["needs you: 0 · findings waiting: 0 · watching: 0 · health: 1", "Health (1):",
    `- [not-starting] board: the board holds every queued run on purpose: ${LOAD_HOLD}, for 11 min (11 min) -> no board action: the board starts them once this hold ends`]);
});

test("needs_attention does not list a hold shorter than the watchdog's no-start window: that is the board working as meant", async () => {
  const health = healthOf({ freeSlots: 5, startable: 0, holding: LOAD_HOLD, holdingForMs: NO_START_MS - MINUTE, sinceLastStartMs: 40 * MINUTE });
  assert.equal(await attentionOf(BOARD, health), "needs you: 0 · findings waiting: 0 · watching: 0 · health: 0\nNothing needs attention.");
});

testEach("against a board older than A11-473, with no hold duration, the time since the last start stands in for it", [
  { name: "45 minutes since the last start: listed", sinceLastStartMs: 45 * MINUTE, listed: /for 45 min/ },
  { name: "no start since the board began: listed", sinceLastStartMs: null, listed: /, since the board began/ },
  { name: "5 minutes since the last start: the hold cannot be older, so not listed", sinceLastStartMs: 5 * MINUTE, listed: null },
], async ({ sinceLastStartMs, listed }) => {
  const text = await attentionOf(BOARD, healthOf({ freeSlots: 5, startable: 0, holding: LOAD_HOLD, sinceLastStartMs }));
  if (listed === null) return assert.equal(text, "needs you: 0 · findings waiting: 0 · watching: 0 · health: 0\nNothing needs attention.");
  assert.match(text, /^needs you: 0 · findings waiting: 0 · watching: 0 · health: 1\nHealth \(1\):/);
  assert.match(text, listed);
});

test("a paused queue that also holds is listed once, by the paused item, since when the hold began", async () => {
  const health = healthOf({ freeSlots: 5, startable: 0, holding: "4 queued, and the queue is paused", holdingForMs: 30 * MINUTE, sinceLastStartMs: 45 * MINUTE });
  const answer = await toolOf("needs_attention", fakeBoard({ ...routesOf(BOARD, health), "GET /api/queue": queueOf(BOARD, { max: 10, paused: true }) })).call({ detail: true });
  const { items } = JSON.parse(answer.text) as AttentionItems;
  assert.deepEqual(items, [{ kind: "not-starting", key: null, reason: "the board is paused with 4 queued runs", since: NOW - 30 * MINUTE, act: "unpause()", lane: "health" }]);
});

test("needs_attention lists no hold when nothing is queued: an update draining an idle board holds back no run", async () => {
  const health = healthOf({ freeSlots: 5, startable: 0, holding: "an update is draining, so no run starts until it has applied", holdingForMs: 25 * MINUTE, sinceLastStartMs: 40 * MINUTE });
  assert.equal(await attentionOf(BOARD.filter(({ phase }) => phase !== "queued"), health), "needs you: 0 · findings waiting: 0 · watching: 0 · health: 0\nNothing needs attention.");
});

const CAUSE: BoardSignal = { kind: "pressure-cause", key: "A11-501", since: NOW - 6 * MINUTE, act: "the board stops the command at 10 min; to end it now, stop the run's command in its pane",
  reason: "A11-501's command `ugrep -rli foresay .` (pid 4242) moved 41.0 GB in 6 min while io full held 3 starts; the board stops it at 10 min" };

test("HEY-159: a pressure-cause signal is one item with the ticket, the reason and what acts, and gives way to the generic hold item", async () => {
  const health = healthOf({ freeSlots: 5, startable: 0, holding: "4 queued, and the host is under pressure", holdingForMs: NO_START_MS + MINUTE, sinceLastStartMs: 40 * MINUTE });
  const routes = { ...routesOf(BOARD, health), "GET /api/board-signals": { at: NOW, signals: [CAUSE] } };
  const {text} = await toolOf("needs_attention", fakeBoard(routes)).call({});
  assert.deepEqual(text.split("\n"), ["needs you: 0 · findings waiting: 0 · watching: 1 · health: 0", "Watching (1):", `- [pressure-cause] A11-501: ${CAUSE.reason} (6 min) -> ${CAUSE.act}`]);
  const without = await attentionOf(BOARD, health);
  assert.match(without, /\[not-starting\] board: the board holds every queued run on purpose/, "with no signal the generic item stands");
});
