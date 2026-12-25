// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a state file in a temporary directory; nothing is spawned
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardSignalsPath, loadSignals, setSignals } from "./store.ts";
import type { BoardSignal, DirectoryBody, DirectoryBodyAsync } from "./store.types.ts";
import { boardSignalsRoute } from "./route.ts";
import { syncBoardSignals } from "./sweep.ts";
import type { BoardSignalSourceRun } from "./sweep.types.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import assert from "node:assert/strict";

const FULL: BoardSignal = { kind: "tracker-full", key: null, reason: "the tracker holds 248 of its 250 issues", since: 1, act: "archive closed issues" };
const NOT_STARTING: BoardSignal = { kind: "workflow-not-starting", key: null, reason: "ci.yml ended in startup_failure 3 times", since: 2, act: "fix the workflow" };

const withDirectory = (body: DirectoryBody): void => {
  const directory = mkdtempSync(join(tmpdir(), "board-signals-"));
  try {
    body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const withDirectoryAsync = async (body: DirectoryBodyAsync): Promise<void> => {
  const directory = mkdtempSync(join(tmpdir(), "board-signals-"));
  try {
    await body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

test("A11-533: no file reads as no signals, and each source replaces only its own list", () => withDirectory((directory) => {
  assert.deepEqual(loadSignals(directory), []);
  setSignals(directory, "workflow-startups", [NOT_STARTING]);
  setSignals(directory, "tracker-upkeep", [FULL]);
  assert.deepEqual(loadSignals(directory), [FULL, NOT_STARTING], "in the order of the sources");
  setSignals(directory, "tracker-upkeep", []);
  assert.deepEqual(loadSignals(directory), [NOT_STARTING], "an empty list clears that source alone");
}));

test("HEY-209: the fleet-boxes source's signals are kept beside another source's, and replaced alone", () => withDirectory((directory) => {
  const box: BoardSignal = { kind: "needs-you", key: null, target: "fleet-box:2", reason: "fleet box 2 has been off the network for 2 d 2 h", since: 3, act: "power/network: check box 2" };
  setSignals(directory, "tracker-upkeep", [FULL]);
  setSignals(directory, "fleet-boxes", [box]);
  assert.deepEqual(loadSignals(directory), [FULL, box]);
  setSignals(directory, "fleet-boxes", []);
  assert.deepEqual(loadSignals(directory), [FULL]);
}));

test("A11-533: a file that cannot be read throws, rather than saying nothing needs attention", () => withDirectory((directory) => {
  writeFileSync(boardSignalsPath(directory), "{ not json");
  assert.throws(() => loadSignals(directory));
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ "tracker-upkeep": [{ kind: 7, key: null, reason: "r", since: null, act: "a" }] }));
  assert.throws(() => loadSignals(directory), /is not a record of the board's signals/);
  assert.throws(() => setSignals(directory, "workflow-startups", []), "nor is a bad file written over");
}));

test("HEY-369: a kind a newer release wrote is read and kept, so a roll back does not stop every source", () => withDirectory((directory) => {
  const newer = { kind: "a-kind-from-a-newer-board", key: null, reason: "r", since: 1, act: "a" };
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ stalls: [newer] }));
  setSignals(directory, "tracker-upkeep", []);
  assert.deepEqual(loadSignals(directory), [newer]);
}));

test("A11-552: a signal's target is optional: a file written before the field existed reads, a string target reads, and a target that is no string is refused", () => withDirectory((directory) => {
  const old = { kind: "ticketless-pull", key: null, reason: "r", since: 1, act: "a" };
  const targeted = { kind: "stalled", key: "A11-1", reason: "r", since: 1, act: "a", target: "A11-1" };
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ "ticketless-pulls": [old], stalls: [targeted] }));
  assert.deepEqual(loadSignals(directory), [old, targeted]);
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ stalls: [{ ...targeted, target: 7 }] }));
  assert.throws(() => loadSignals(directory), /is not a record of the board's signals/);
}));

test("A11-533: GET /api/board-signals answers the board's clock and every signal; another route is not its", () => withDirectory((directory) => {
  setSignals(directory, "tracker-upkeep", [FULL]);
  const board = { stateDir: directory, now: () => 42 };
  assert.deepEqual(boardSignalsRoute(board, "GET", "/api/board-signals"), [200, { at: 42, signals: [FULL] }]);
  assert.equal(boardSignalsRoute(board, "POST", "/api/board-signals"), undefined);
  assert.equal(boardSignalsRoute(board, "GET", "/api/session-asks"), undefined);
}));

test("A11-533: the sweep runs the sources' stubs, which write nothing yet and never throw", async () => {
  await assert.doesNotReject(syncBoardSignals({} as PoolContext));
});

test("A11-533: the sweep runs its sources one after the other, so two sources that each take time keep both their lists, and a failed source does not stop the next", () => withDirectoryAsync(async (directory) => {
  const order: string[] = [];
  const slowWriter = (source: "tracker-upkeep" | "workflow-startups", signal: BoardSignal): BoardSignalSourceRun => ({ name: source, sync: async () => {
    order.push(`${source} start`);
    await new Promise((done) => { setTimeout(done, 20); });
    setSignals(directory, source, [signal]);
    order.push(`${source} end`);
  } });
  const failing: BoardSignalSourceRun = { name: "broken", sync: () => Promise.reject(new Error("tracker unreachable")) };
  await syncBoardSignals({} as PoolContext, [slowWriter("tracker-upkeep", FULL), failing, slowWriter("workflow-startups", NOT_STARTING)]);
  assert.deepEqual(order, ["tracker-upkeep start", "tracker-upkeep end", "workflow-startups start", "workflow-startups end"]);
  assert.deepEqual(loadSignals(directory), [FULL, NOT_STARTING]);
}));

test("A11-542: a source this version does not know (a newer release's, before a roll back) is left unread, and the known sources are still read and written", () => withDirectory((directory) => {
  const newer = { kind: "made-up-later", key: null, reason: "r", since: 1, act: "a" };
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ "tracker-upkeep": [FULL], "a-later-source": [newer] }));
  assert.deepEqual(loadSignals(directory), [FULL]);
  setSignals(directory, "workflow-startups", [NOT_STARTING]);
  assert.deepEqual(loadSignals(directory), [FULL, NOT_STARTING]);
}));

test("A11-542: a kind a newer board serves that this version does not know is listed last, never first", () => {
  const unknown = { kind: "made-up-later", key: null, reason: "r", since: 1, act: "a" } as unknown as BoardSignal;
  const items = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: [unknown, FULL] }, 10);
  assert.deepEqual(items.map(({ kind }) => kind), ["tracker-full", "made-up-later"]);
});

test("HEY-143: the retired host-memory list is not read, and is dropped from the file at the next write", () => withDirectory((directory) => {
  const held = { kind: "host-memory", key: null, reason: "the board holds new starts", since: 1, act: "wait" };
  writeFileSync(boardSignalsPath(directory), JSON.stringify({ "host-memory": [held], "tracker-upkeep": [FULL] }));
  assert.deepEqual(loadSignals(directory), [FULL]);
  setSignals(directory, "run-frozen", []);
  assert.doesNotMatch(readFileSync(boardSignalsPath(directory), "utf8"), /host-memory/);
}));

test("HEY-159: a pressure-cause signal from the pressure watch round-trips, and is one item of needs_attention", () => withDirectory((directory) => {
  const cause: BoardSignal = { kind: "pressure-cause", key: "HEY-1", reason: "HEY-1's command `ugrep` (pid 4242) moved 41.0 GB in 6 min while io full held 3 starts", since: 5, act: "the board stops the command at 10 min" };
  setSignals(directory, "pressure-watch", [cause]);
  setSignals(directory, "run-frozen", []);
  assert.deepEqual(loadSignals(directory), [cause]);
  assert.deepEqual(attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: loadSignals(directory) }, 10), [{ kind: "pressure-cause", lane: "watching", key: "HEY-1", reason: cause.reason, since: 5, act: cause.act }]);
  setSignals(directory, "pressure-watch", []);
  assert.deepEqual(loadSignals(directory), []);
}));

test("HEY-410: the sweep starts no further source once the board is stopping", async () => {
  const ran: string[] = [];
  const source = (name: string): BoardSignalSourceRun => ({ name, sync: async () => { ran.push(name); markBoardStopping(); } });
  await takingStopBack(() => syncBoardSignals({} as PoolContext, [source("first"), source("second")]));
  assert.deepEqual(ran, ["first"]);
});
