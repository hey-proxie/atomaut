/**
 * HEY-138: a worker's finding in a repository that moved is filed on the board that owns it, or held, and never filed here.
 */
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { trackerWriteRoute } from "../board-routes/tracker-write-route.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { ForwardAnswer, ForwardRequest } from "../remote-access/remote-proxy.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE } from "./agent-filing/found.ts";
import { loadHeld } from "./held/held.ts";
import { loadLedger } from "./ledger.ts";
import type { Options } from "./moved-repository.types.ts";
import { QUIET_MS, syncBoardFiling } from "./sweep.ts";

const T0 = Date.UTC(2026, 11, 16, 8);
/** When the run wrote its findings, which is how long they have waited. */
const WRITTEN = T0 - 3 * 60 * 60 * 1000;
const MOVED_TO = "hey-proxie/atomaut";
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: T0, configured: "a11ign/agent-org", movedTo: MOVED_TO };
const PUSH: RepositoryHold = { kind: "push", reason: "denied", since: T0 };
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: ["Hey-Proxie/Atomaut"] };
const FINDING = { title: "the board drops a note", description: "In src/x.ts, a note is lost.", existing: null, escalation: null };
const ID = `found:X-1:${findingHash(FINDING.title)}`;
const FILED = { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };

/**
 * A board holding the run X-1, finished, which worked in `repos`, with `findings` in its ticket's folder.
 *
 * @param findings the run's `found-on-path.json`
 * @param options what the test changes
 */
function boardOf(findings: unknown, options: Options = {}) {
  const stateDirectory = temporaryDirectory("moved-repo-");
  const tracker = createFakeTracker([fakeTicket("X-1", { team: "X", title: "The run's ticket" }), fakeTicket("X-2", { team: "X", title: "Another" })]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const entry = { ticket: { key: "X-1" }, phase: "finished", repos: options.repos ?? ["agent-org"] } as unknown as Entry;
  const queue = { entries: [entry], repoHolds: options.holds ?? { "agent-org": TRANSFER } };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: options.dailyCap ?? 10 } };
  const clock = { ms: T0 };
  const context = { source: tracker, store: { get: () => queue }, settings, now: () => clock.ms } as unknown as PoolContext;
  const sent: ForwardRequest[] = [];
  const owning: OwningBoardDependencies = {
    read: () => ({ connections: options.connections ?? [], refusal: null, migrated: null }),
    connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
    forward: async (_target, request) => {
      sent.push(request);
      return (options.answer ?? (async () => FILED))(request);
    },
  };
  mkdirSync(ticketDirectory(settings as never, "X-1"), { recursive: true });
  const file = join(ticketDirectory(settings as never, "X-1"), FOUND_FILE);
  writeFileSync(file, JSON.stringify(findings));
  utimesSync(file, WRITTEN / 1000, WRITTEN / 1000);
  const said: string[] = [];
  return {
    sent, said, tracker, leave: () => { queue.entries = []; },
    pass: () => syncBoardFiling(context, (line) => { said.push(line); }, owning),
    advance: (ms: number) => { clock.ms += ms; },
    ledger: () => loadLedger(stateDirectory),
    held: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held"),
    heldFilings: () => loadHeld(stateDirectory),
    filedHere: () => [tracker.ticketOf("FAKE-1"), ...tracker.relations].filter(Boolean),
  };
}

test("HEY-138: with no connection naming where the repository went, nothing is filed here and one filing-held item names it, pass after pass", async () => {
  const board = boardOf([FINDING]);
  await board.pass();
  await board.pass();
  assert.deepEqual(board.filedHere(), []);
  assert.deepEqual(board.sent, []);
  assert.deepEqual(board.held(), [{ kind: "filing-held", key: null, since: WRITTEN, target: ID,
    reason: `X-1's worker found "the board drops a note" in agent-org, which moved to ${MOVED_TO}: not filed on this board`,
    act: `file it on the board that owns ${MOVED_TO}, or add "${MOVED_TO}" to the repos of that board's connection in connections.json and the board files it there on its next pass` }]);
});

test("HEY-160: a finding held while no board owns its repository is a held filing that says it was sent to another board", async () => {
  const board = boardOf([FINDING]);
  await board.pass();
  assert.deepEqual(board.heldFilings(), [{ id: ID, title: FINDING.title, runKey: "X-1", why: "moved", escalation: null, since: WRITTEN }]);
});

test("HEY-628: a finding held for another board keeps the place it names", async () => {
  const board = boardOf([{ ...FINDING, description: 'In `src/x/notes.ts` the step "a note is lost" reads `src/x/index.ts`.' }]);
  await board.pass();
  assert.deepEqual(board.heldFilings()[0].place, { files: ["src/x/notes.ts", "src/x/index.ts"], names: ["a note is lost"], paths: [] });
});

test("HEY-138: with a connection that owns it, the finding is filed there once, counted against no cap here, and a second pass sends nothing", async () => {
  const board = boardOf([FINDING], { connections: [OWNER] });
  await board.pass();
  await board.pass();
  assert.deepEqual(board.sent.map(({ method, path }) => `${method} ${path}`), ["POST /api/tracker/tickets"]);
  assert.deepEqual(JSON.parse(board.sent[0].body ?? ""), { title: FINDING.title, description: `${FINDING.description}\n\nFound by X-1's worker outside its ticket's Region.\n`, who: "X-1's worker", priority: "none", unlessCovered: true, foundBy: ["X-1"], confirm: true });
  assert.equal(board.ledger().filed[ID]?.key, "B-9");
  assert.deepEqual(Object.values(board.ledger().perDay), [0]);
  assert.deepEqual(board.filedHere(), []);
  assert.deepEqual(board.held(), []);
  assert.deepEqual(board.said, [`board filing: filed B-9 on atomaut for ${ID}: agent-org moved to ${MOVED_TO}`]);
});

test("HEY-218: a finding whose title an open ticket of the owning board names creates no second ticket there, and is recorded against that ticket, once", async () => {
  const owningTracker = createFakeTracker([fakeTicket("B-1", { team: "B", title: FINDING.title })]);
  owningTracker.setFiling({ teams: ["B"], labels: { B: ["Ticket mode"] } });
  const owningBoard = async (request: ForwardRequest): Promise<ForwardAnswer> => {
    const [status, body] = (await trackerWriteRoute({ source: owningTracker, now: () => T0 }, { method: "POST", path: request.path, body: JSON.parse(request.body ?? "{}") })) ?? [404, {}];
    return { status, body: JSON.stringify(body) };
  };
  const board = boardOf([FINDING], { connections: [OWNER], answer: owningBoard });
  await board.pass();
  await board.pass();
  assert.deepEqual(board.sent.map(({ path }) => path), ["/api/tracker/tickets"]);
  assert.equal(JSON.parse(board.sent[0].body ?? "").unlessCovered, true);
  assert.equal(owningTracker.ticketOf("FAKE-1"), undefined, "the owning board filed nothing");
  assert.equal(board.ledger().filed[ID]?.key, "B-1");
  assert.deepEqual(Object.values(board.ledger().perDay), [0]);
  assert.deepEqual(board.said,[`board filing: ${ID} is covered by B-1 on atomaut, so nothing was filed: agent-org moved to ${MOVED_TO}`]);
});

test("HEY-138: the daily cap of this board's tracker does not hold a finding bound for another board", async () => {
  const board = boardOf([FINDING], { connections: [OWNER], dailyCap: 0 });
  await board.pass();
  assert.equal(board.sent.length, 1);
});

test("HEY-138: a finding that names a ticket of this board is not related to it, since that ticket's board no longer owns the code", async () => {
  const board = boardOf([{ ...FINDING, existing: "X-2" }]);
  await board.pass();
  assert.deepEqual(board.filedHere(), []);
  assert.equal(board.held().length, 1);
});

test("HEY-138: a push hold on another of the run's repositories does not hide that one of them moved", async () => {
  const board = boardOf([FINDING], { repos: ["plugin", "agent-org"], holds: { plugin: PUSH, "agent-org": TRANSFER } });
  await board.pass();
  assert.deepEqual(board.filedHere(), []);
  assert.equal(board.held().length, 1);
});

test("HEY-138: a run whose repository has not moved has its finding filed here, as before, even while another repository has", async () => {
  const board = boardOf([FINDING], { repos: ["plugin"], connections: [OWNER] });
  await board.pass();
  assert.equal(board.tracker.ticketOf("FAKE-1")?.title, FINDING.title);
  assert.deepEqual(board.sent, []);
});

test("HEY-138: a send that got no answer may have filed it, so it is never sent again, and is held for a person even once the hold is gone", async () => {
  const holds: Record<string, RepositoryHold> = { "agent-org": TRANSFER };
  const board = boardOf([FINDING], { connections: [OWNER], holds, answer: async () => { throw new Error("no answer within 30 seconds"); } });
  await board.pass();
  board.advance(QUIET_MS + 1);
  delete holds["agent-org"];
  await board.pass();
  assert.equal(board.sent.length, 1);
  assert.deepEqual(board.filedHere(), []);
  assert.deepEqual(board.held().map(({ target, reason }) => [target, reason]), [[ID,
    `X-1's worker found "${FINDING.title}": no answer from atomaut at https://atomaut.example (no answer within 30 seconds): check that board before filing it again`]]);
});

test("HEY-138: a filing the owning board refuses is said with its words, left alone for a while, then tried again", async () => {
  const board = boardOf([FINDING], { connections: [OWNER], answer: async () => ({ status: 502, body: JSON.stringify({ error: "the tracker did not file the ticket: no" }) }) });
  await board.pass();
  await board.pass();
  assert.equal(board.sent.length, 1);
  assert.deepEqual(board.said, [`board filing: ${ID} was not filed: atomaut did not file it: the tracker did not file the ticket: no`]);
  assert.equal(board.ledger().filed[ID], undefined);
  assert.deepEqual(board.heldFilings().map(({ id, why }) => [id, why]), [[ID, "moved"]], "HEY-265: it is still held meanwhile, so it is known once its run has left the queue");
  board.advance(QUIET_MS + 1);
  await board.pass();
  assert.equal(board.sent.length, 2);
  assert.deepEqual(board.filedHere(), []);
});

test("HEY-265: a finding held as moved whose run left the queue stays held, and says that a person files it there", async () => {
  const board = boardOf([FINDING]);
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.filedHere(), []);
  assert.deepEqual(board.heldFilings().map(({ id, why, since }) => ({ id, why, since })), [{ id: ID, why: "moved", since: WRITTEN }]);
  assert.match(board.held()[0].act, /^its run has left the queue, so the board does not send it: file it by hand/);
});
