/**
 * HEY-523: a finding that names no rule and was seen on one page or in one reading only stays held, and is filed once a person releases it
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE, parseFindings } from "./agent-filing/found.ts";
import { loadHeld } from "./held/held.ts";
import { loadMarks, saveMarks, withReleased } from "./held/marks.ts";
import { loadLedger } from "./ledger.ts";
import { syncBoardFiling } from "./sweep.ts";

const NOW = Date.UTC(2026, 11, 28, 8);
const TITLE = "one heading reads oddly";
const ID = `found:X-1:${findingHash(TITLE)}`;
const finding = (more: Readonly<Record<string, unknown>> = {}) => ({ title: TITLE, description: "Seen once.", ...more });

/** A board with room under its cap, whose finished run X-1 wrote `found`. */
function boardOf(...found: readonly unknown[]) {
  const stateDirectory = temporaryDirectory("single-finding-");
  const tracker = createFakeTracker([fakeTicket("X-1", { team: "X", title: "The run's ticket" }), fakeTicket("X-2", { team: "X", title: "An open ticket" })]);
  tracker.setFiling({ teams: ["X"], labels: { X: ["Ticket mode"] } });
  const queue = { entries: [{ ticket: { key: "X-1" }, phase: "finished", repos: [] } as unknown as Entry] };
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap: 10 }, clones: {} };
  const codeHost = { readPullMerge: async () => ({ state: "merged" }) };
  const context = { deps: {}, source: tracker, codeHost, store: { get: () => queue }, settings, now: () => NOW } as unknown as PoolContext;
  const owning: OwningBoardDependencies = { read: () => ({ connections: [], refusal: null, migrated: null }), connect: () => { throw new Error("unused"); }, forward: async () => { throw new Error("unused"); } };
  mkdirSync(ticketDirectory(settings as never, "X-1"), { recursive: true });
  writeFileSync(join(ticketDirectory(settings as never, "X-1"), FOUND_FILE), JSON.stringify(found));
  return {
    pass: () => syncBoardFiling(context, () => {}, owning),
    leave: () => { queue.entries = []; },
    release: () => { saveMarks(stateDirectory, withReleased(loadMarks(stateDirectory), ID, NOW)); },
    filed: () => tracker.ticketOf("FAKE-1")?.title,
    dropped: () => loadLedger(stateDirectory).dropped ?? {},
    held: () => loadHeld(stateDirectory).map(({ title, why }) => ({ title, why })),
    severities: () => loadHeld(stateDirectory).map(({ severity }) => severity),
    reasons: () => loadSignals(stateDirectory).filter(({ kind }) => kind === "filing-held").map(({ reason }) => reason),
  };
}

testEach("HEY-523: a finding marked as one page stays held at the fill, with room under the cap", [
  { name: "one page", single: "page", why: "one-page", words: "seen on one page only" },
  { name: "one reading", single: "reading", why: "one-reading", words: "seen in one reading only" },
], async ({ single, why, words }) => {
  const board = boardOf(finding({ single }));
  await board.pass();
  assert.equal(board.filed(), undefined);
  assert.deepEqual(board.held(), [{ title: TITLE, why }]);
  assert.deepEqual(board.reasons(), [`X-1's worker found "${TITLE}": a person decides: ${words}`]);
});

test("HEY-523: a finding with no mark is filed", async () => {
  const board = boardOf(finding());
  await board.pass();
  assert.equal(board.filed(), TITLE);
});

test("HEY-523: a marked finding about another repository is held as seen once, not as another board's", async () => {
  const board = boardOf(finding({ single: "page", repository: "acme/shop" }));
  await board.pass();
  assert.deepEqual(board.held(), [{ title: TITLE, why: "one-page" }]);
});

test("HEY-523: it stays held after its run has left the queue, and a released one is filed", async () => {
  const board = boardOf(finding({ single: "page" }));
  await board.pass();
  board.leave();
  await board.pass();
  assert.deepEqual(board.held(), [{ title: TITLE, why: "one-page" }]);
  board.release();
  await board.pass();
  assert.equal(board.filed(), TITLE);
});

test("HEY-523: a marked finding that names an existing ticket is related to it and not held", async () => {
  const board = boardOf(finding({ single: "page", existing: "X-2" }));
  await board.pass();
  assert.deepEqual(board.held(), []);
  assert.equal(board.filed(), undefined);
});

test("HEY-523: a marked finding whose step has happened is dropped, not held", async () => {
  const board = boardOf(finding({ single: "page", step: { after: "https://github.com/a/b/pull/7", needs: "merged" } }));
  await board.pass();
  assert.deepEqual(board.held(), []);
  assert.equal(board.filed(), undefined);
  assert.deepEqual(Object.keys(board.dropped()), [ID]);
});

test("HEY-523: a single that is neither page nor reading is said and read as not given", () => {
  const read = parseFindings(JSON.stringify([finding({ single: "twice" })]), "X-1");
  assert.equal(read.findings[0]?.single, undefined);
  assert.deepEqual(read.skipped, ["finding 1 of X-1 has a single that is not page or reading: read as not marked level=info"]);
});

test("HEY-523: a held finding keeps its severity", async () => {
  const board = boardOf(finding({ single: "page", severity: "defect" }));
  await board.pass();
  assert.deepEqual(board.severities(), ["defect"]);
});
