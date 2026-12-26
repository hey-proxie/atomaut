// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake in memory, and the owning board is a function; nothing is spawned and no network is reached
/**
 * HEY-217: the board's own detector items (`stalled`, `ticketless-pull`, `workflow-not-starting`) about a repository the board holds because it moved are filed on the board that owns it, or held naming that board, and never filed here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { type BoardSignal, loadSignals, setSignals } from "../board-signals/store.ts";
import { saveUpkeep } from "../tracker-upkeep/state.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Queue, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import type { ForwardRequest } from "../remote-access/remote-proxy.ts";
import { loadHeld } from "./held.ts";
import { loadLedger } from "./ledger.ts";
import { syncBoardFiling } from "./sweep.ts";
import type { Options, FiledBody } from "./detector-moved.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const T0 = Date.UTC(2026, 11, 16, 8);
const HOUR = 60 * 60 * 1000;
const MOVED_TO = "hey-proxie/atomaut";
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: T0, configured: "a11ign/agent-org", movedTo: MOVED_TO };
const PUSH: RepositoryHold = { kind: "push", reason: "denied", since: T0 };
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: ["Hey-Proxie/Atomaut"] };
const FILED = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };

const PULL = "https://github.com/a11ign/agent-org/pull/7";
const NEW_NAME_PULL = "https://github.com/hey-proxie/atomaut/pull/7";
const WORKFLOW = "a11ign/agent-org:.github/workflows/ci.yml";
const signalOf = (kind: BoardSignal["kind"], target: string): BoardSignal => ({ kind, key: null, target, reason: `${kind} about ${target}`, since: T0, act: "nothing acts on it" });
const TICKETLESS = signalOf("ticketless-pull", PULL);

/**
 * How many items a board with `holds` sent to the owner and filed here, two passes on.
 *
 * @param holds the board's repository holds
 */
async function sentAndFiled(holds: Queue["repoHolds"]): Promise<number[]> {
  const board = boardOf([TICKETLESS], { connections: [OWNER], holds });
  await board.pass();
  await board.pass(7 * HOUR);
  return [board.sent.length, board.filedHere().length];
}

/**
 * A board whose detectors report `signals`, with no run on its queue.
 *
 * @param signals the detectors' items
 * @param options what the test changes
 */
function boardOf(signals: readonly BoardSignal[], options: Options = {}) {
  const stateDirectory = temporaryDirectory("detector-moved-");
  const tracker = createFakeTracker([fakeTicket("X-1", { team: "X", title: "A ticket" })]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const queue = { entries: [], repoHolds: "holds" in options ? options.holds : { "agent-org": TRANSFER } };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: options.dailyCap ?? 10 } };
  const clock = { ms: T0 };
  const context = { source: tracker, store: { get: () => queue }, settings, now: () => clock.ms } as unknown as PoolContext;
  const sent: ForwardRequest[] = [];
  const owning: OwningBoardDependencies = {
    read: () => ({ connections: options.connections ?? [], refusal: null, migrated: null }),
    connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
    forward: async (_target, request) => {
      sent.push(request);
      return (options.answer ?? (async () => FILED))();
    },
  };
  const detect = (each: readonly BoardSignal[]): void => setSignals(stateDirectory, "stalls", each);
  detect(signals);
  if (options.full === true) saveUpkeep(stateDirectory, { countedAt: null, active: 249, limit: 250, archivedAt: null });
  return {
    sent, tracker, detect,
    pass: async (waited = 0) => { clock.ms += waited; await syncBoardFiling(context, () => {}, owning); },
    ledger: () => loadLedger(stateDirectory),
    held: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held"),
    heldFilings: () => loadHeld(stateDirectory),
    filedHere: () => [tracker.ticketOf("FAKE-1")].filter(Boolean),
  };
}

const bodyOf = (request: ForwardRequest): FiledBody => JSON.parse(request.body ?? "");

test("HEY-217: a ticketless-pull item about a repository held for a transfer is filed on the board that owns it, once, counted against no cap here", async () => {
  const board = boardOf([TICKETLESS], { connections: [OWNER] });
  await board.pass();
  await board.pass(7 * HOUR);
  await board.pass(HOUR);
  assert.deepEqual(board.sent.map(({ method, path }) => `${method} ${path}`), ["POST /api/tracker/tickets"]);
  assert.equal(bodyOf(board.sent[0]).title, `ticketless-pull: ${PULL}`);
  assert.equal(bodyOf(board.sent[0]).who, "the board");
  assert.equal("foundBy" in bodyOf(board.sent[0]), false, "HEY-420: two detector items can differ in a number alone, so likeness never joins them");
  assert.ok(bodyOf(board.sent[0]).description.includes(`Detector target: ticketless-pull ${PULL}`));
  assert.deepEqual(board.filedHere(), []);
  assert.equal(board.ledger().filed[`ticketless-pull:${PULL}`]?.key, "B-9");
  assert.deepEqual(Object.values(board.ledger().perDay), [0]);
});

test("HEY-217: a pull request addressed by the name the repository moved to is sent to the owner too", async () => {
  const board = boardOf([signalOf("ticketless-pull", NEW_NAME_PULL)], { connections: [OWNER] });
  await board.pass();
  await board.pass(7 * HOUR);
  assert.equal(board.sent.length, 1);
  assert.deepEqual(board.filedHere(), []);
});

test("HEY-217: a stalled item with no key and a workflow-not-starting item are each sent to the owner", async () => {
  const board = boardOf([signalOf("stalled", PULL), signalOf("workflow-not-starting", WORKFLOW)], { connections: [OWNER] });
  await board.pass();
  await board.pass(7 * HOUR);
  assert.deepEqual(board.sent.map((request) => bodyOf(request).title).toSorted(compareCodeUnits), [`stalled: ${PULL}`, `workflow-not-starting: ${WORKFLOW}`]);
  assert.deepEqual(board.filedHere(), []);
});

test("HEY-217: with no connection naming where the repository went, nothing is filed or sent and the item is held, naming that board, pass after pass", async () => {
  const board = boardOf([TICKETLESS]);
  await board.pass();
  await board.pass(7 * HOUR);
  await board.pass(HOUR);
  assert.deepEqual(board.filedHere(), []);
  assert.deepEqual(board.sent, []);
  const id = `ticketless-pull:${PULL}`;
  assert.deepEqual(board.heldFilings(), [{ id, title: `ticketless-pull: ${PULL}`, runKey: null, why: "moved", escalation: null, since: T0 }]);
  assert.deepEqual(board.held().map(({ target, reason }) => [target, reason]), [[id,
    `the board's detector item "ticketless-pull: ${PULL}" is about a11ign/agent-org, which moved to ${MOVED_TO}: not filed on this board`]]);
  assert.ok(board.held()[0].act.includes(`add "${MOVED_TO}" to the repos`));
});

test("HEY-217: an item that is not yet due is neither sent nor held", async () => {
  const board = boardOf([TICKETLESS], { connections: [OWNER] });
  await board.pass();
  await board.pass(HOUR);
  assert.deepEqual([board.sent, board.held()], [[], []]);
});

test("HEY-217: a send that got no answer is never sent again and is held, and its entry is forgotten once the detector stops seeing the item", async () => {
  const board = boardOf([TICKETLESS], { connections: [OWNER], answer: async () => { throw new Error("no answer within 30 seconds"); } });
  const id = `ticketless-pull:${PULL}`;
  await board.pass();
  await board.pass(7 * HOUR);
  await board.pass(HOUR);
  assert.equal(board.sent.length, 1);
  assert.ok(Object.hasOwn(board.ledger().unconfirmed ?? {}, id));
  assert.ok(board.held()[0].act.includes("dismiss it here with filing_dismiss"));
  board.detect([]);
  await board.pass(HOUR);
  assert.equal(Object.hasOwn(board.ledger().unconfirmed ?? {}, id), false);
});

test("HEY-217: a push hold, or no hold at all, files the item on this board as before", async () => {
  for (const holds of [{ "agent-org": PUSH }, undefined]) assert.deepEqual(await sentAndFiled(holds), [0, 1]);
});

test("HEY-217: an item whose target names no repository is filed here as before", async () => {
  const board = boardOf([signalOf("workflow-not-starting", "no-colon-here")], { connections: [OWNER] });
  await board.pass();
  await board.pass(7 * HOUR);
  assert.deepEqual([board.sent.length, board.filedHere().length], [0, 1]);
});

test("HEY-217: neither a daily cap of 0 nor a full tracker holds an item bound for another board", async () => {
  const board = boardOf([TICKETLESS], { connections: [OWNER], dailyCap: 0, full: true });
  await board.pass();
  await board.pass(7 * HOUR);
  assert.equal(board.sent.length, 1);
});
