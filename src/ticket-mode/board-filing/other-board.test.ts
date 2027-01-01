/**
 * HEY-318: a worker's finding goes to the board that owns the repository it is about: this board's is filed here, another board's is filed there, and an unknown one is held.
 */
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { ForwardRequest } from "../remote-access/remote-proxy.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import type { OriginRun } from "../reviewer-port/reviewer-port.types.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE } from "./agent-filing/found.ts";
import { loadHeld } from "./held/held.ts";
import { didTake, release } from "./into-ticket/taken-ids.ts";
import { loadLedger } from "./ledger.ts";
import { syncBoardFiling } from "./sweep.ts";

const NOW = Date.UTC(2026, 11, 23, 8);
const THEIRS = "hey-proxie/atomaut";
const OWNER: Connection = { name: "atomaut", kind: "https", origin: "https://atomaut.example", keyFile: "/k", repos: [THEIRS] };
const TRANSFER: RepositoryHold = { kind: "transfer", reason: "moved", since: NOW, configured: "a11ign/agent-org", movedTo: "hey-proxie/agent-org" };
const TITLE = "the board drops a note";
const finding = (more: Readonly<Record<string, unknown>> = {}) => ({ title: TITLE, description: "In src/x.ts, a note is lost.", ...more });
const idOf = (title: string) => `found:X-1:${findingHash(title)}`;

/**
 * A board whose run X-1 worked in `plugin` and in the transferred `agent-org`, with `found` in its folder. It keeps a clone of its own repository and, as its tool, one of another board's.
 *
 * @param found the run's `found-on-path.json`
 * @param connections the connections it starts with
 */
function boardOf(found: unknown, connections: readonly Connection[] = [OWNER]) {
  const stateDirectory = temporaryDirectory("other-board-");
  const tracker = createFakeTracker([fakeTicket("X-1", { team: "X", title: "The run's ticket" })]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const entry = { ticket: { key: "X-1" }, phase: "finished", repos: ["plugin", "agent-org"] } as unknown as Entry;
  const queue = { entries: [entry], repoHolds: { "agent-org": TRANSFER } };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: 10 }, clones: { plugin: cloneOf("a11ign/plugin"), atomaut: cloneOf(THEIRS) } };
  const codeHost = { readPullMerge: async () => ({ state: "merged" }) };
  const context = { deps: { originRun }, source: tracker, codeHost, store: { get: () => queue }, settings, now: () => NOW } as unknown as PoolContext;
  const sent: ForwardRequest[] = [];
  let listed = connections;
  const owning: OwningBoardDependencies = {
    read: () => ({ connections: listed, refusal: null, migrated: null }),
    connect: () => ({ reach: async () => ({ key: "k", host: "h", address: { origin: "https://atomaut.example" }, terminal: (template) => template }), close: () => {} }),
    forward: async (_target, request) => {
      sent.push(request);
      return { status: 200, body: JSON.stringify({ key: "B-9", url: "https://tracker.example.invalid/B-9" }) };
    },
  };
  mkdirSync(ticketDirectory(settings as never, "X-1"), { recursive: true });
  writeFileSync(join(ticketDirectory(settings as never, "X-1"), FOUND_FILE), JSON.stringify([found]));
  const said: string[] = [];
  return {
    sent, said, stateDir: stateDirectory,
    pass: () => syncBoardFiling(context, (line) => { said.push(line); }, owning),
    leave: () => { queue.entries = []; },
    list: (next: readonly Connection[]) => { listed = next; },
    age: (days: number) => {
      const writtenAt = new Date(NOW - days * 24 * 60 * 60 * 1000);
      utimesSync(join(ticketDirectory(settings as never, "X-1"), FOUND_FILE), writtenAt, writtenAt);
    },
    filedHere: () => tracker.ticketOf("FAKE-1")?.title,
    ledger: () => loadLedger(stateDirectory),
    held: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held"),
    heldWhy: () => loadHeld(stateDirectory).map(({ why }) => why),
  };
}

/** Each clone's `origin` URL, by folder, which `originRun` answers as `git remote get-url` does (`origin-run.e2e.test.ts`). */
const origins = new Map<string, string>();
const originRun: OriginRun = async (path) => {
  const url = origins.get(path);
  return url === undefined ? { status: 2, stdout: "" } : { status: 0, stdout: `${url}\n` };
};

/**
 * A folder that is a clone of `slug` on GitHub, as far as `originRun` says.
 *
 * @param slug the `owner/name`
 */
function cloneOf(slug: string): string {
  const directory = temporaryDirectory("other-board-clone-");
  origins.set(directory, `https://github.com/${slug}.git`);
  return directory;
}

testEach("HEY-318: a finding about this board's own repository is filed here, though its run also worked in a transferred one", [
  { name: "named by owner/name", repository: "a11ign/plugin" },
  { name: "named by clone key", repository: "plugin" },
], async ({ repository }) => {
  const board = boardOf(finding({ repository }));
  await board.pass();
  assert.equal(board.filedHere(), TITLE);
  assert.deepEqual(board.sent, []);
});

testEach("HEY-318: a finding about another board's repository is filed there once, not here, though a clone of it is kept here", [
  { name: "given as repository", found: finding({ repository: THEIRS }) },
  { name: "given as the clone key of the checkout", found: finding({ repository: "atomaut" }) },
  { name: "named by the title alone", found: finding({ title: `${THEIRS} drops a note` }) },
], async ({ found }) => {
  const board = boardOf(found);
  await board.pass();
  await board.pass();
  assert.equal(board.sent.length, 1);
  assert.equal(JSON.parse(board.sent[0].body ?? "").title, found.title);
  assert.equal(board.filedHere(), undefined);
  assert.deepEqual(board.held(), []);
  assert.equal(board.ledger().filed[idOf(found.title)]?.key, "B-9");
  assert.deepEqual(board.said, [`board filing: filed B-9 on atomaut for ${idOf(found.title)}: ${THEIRS} belongs to atomaut`]);
});

test("HEY-318: a finding about an unknown repository is neither filed nor sent, and is held with the repository in its reason", async () => {
  const board = boardOf(finding({ repository: "acme/shop" }));
  await board.pass();
  assert.equal(board.filedHere(), undefined);
  assert.deepEqual(board.sent, []);
  assert.deepEqual(board.heldWhy(), ["moved"]);
  assert.deepEqual(board.held().map(({ reason, act }) => ({ reason, act })), [{
    reason: `X-1's worker found "${TITLE}" in acme/shop, which is neither one of this board's nor in any connection's repos: not filed on this board`,
    act: `file it on the board that owns acme/shop, or add "acme/shop" to the repos of that board's connection in connections.json and the board files it there on its next pass, or drop it with filing_dismiss`,
  }]);
});

test("HEY-318: with no connection listing it, a repository with a clone here is this board's", async () => {
  const board = boardOf(finding({ repository: THEIRS }), []);
  await board.pass();
  assert.equal(board.filedHere(), TITLE);
});

test("HEY-318: a held finding of an unknown repository is sent once a connection lists it, even after its run left the queue", async () => {
  const board = boardOf(finding({ repository: "acme/shop" }), []);
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.sent, []);
  board.list([{ ...OWNER, repos: ["acme/shop"] }]);
  await board.pass();
  assert.equal(board.sent.length, 1);
  assert.equal(board.ledger().filed[idOf(TITLE)]?.key, "B-9");
});

test("HEY-318: a title that names two other boards' repositories says neither, so the run's moved repository decides", async () => {
  const board = boardOf(finding({ title: `${THEIRS} and acme/shop differ` }), [{ ...OWNER, repos: [THEIRS, "acme/shop"] }]);
  await board.pass();
  assert.deepEqual(board.sent, []);
  assert.match(board.held()[0].reason, /in agent-org, which moved to hey-proxie\/agent-org/);
});

testEach("HEY-318: a finding for another board, or an unknown repository, whose step has happened is dropped, neither sent nor held", [
  { name: "another board's", repository: THEIRS },
  { name: "unknown", repository: "acme/shop" },
  { name: "of a run whose repository moved, naming none", repository: undefined },
], async ({ repository }) => {
  const board = boardOf(finding({ repository, step: { after: "https://github.com/hey-proxie/atomaut/pull/7", needs: "merged" } }));
  await board.pass();
  assert.deepEqual(board.sent, []);
  assert.deepEqual(board.held(), []);
  assert.equal(board.ledger().dropped?.[idOf(TITLE)]?.title, TITLE);
});

test("HEY-318: an escalation item is held for a person before the repository is looked at", async () => {
  const board = boardOf(finding({ repository: THEIRS, escalation: "access" }));
  await board.pass();
  assert.deepEqual(board.sent, []);
  assert.deepEqual(board.heldWhy(), ["escalation"]);
});

test("HEY-609: an old finding sent to the board that owns its repository says its age", async () => {
  const board = boardOf(finding({ repository: THEIRS }));
  board.age(3);
  await board.pass();
  assert.match(JSON.parse(board.sent[0].body ?? "").description, /^Found 3 days ago, on 2026-12-20: check first that it still happens\./);
});

test("HEY-674: a finding of another board's repository is not sent to it while a call has taken it here", async () => {
  const board = boardOf(finding({ repository: THEIRS }));
  didTake(board.stateDir, [idOf(TITLE)], "call");
  await board.pass();
  assert.deepEqual(board.sent, []);
  release(board.stateDir, [idOf(TITLE)]);
  await board.pass();
  assert.equal(board.sent.length, 1);
});
