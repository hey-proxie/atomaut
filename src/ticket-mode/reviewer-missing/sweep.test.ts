/** HEY-66: a reviewer that is on in settings and not in the pool is logged, listed and shown until it is mended, never silent. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { loadSignals } from "../board-signals/store.ts";
import { SOURCES, syncBoardSignals } from "../board-signals/sweep.ts";
import { endReviewHolds } from "../merge-holds/review.ts";
import { readHolds, writeHolds } from "../merge-holds/store.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { claimWarningOf } from "../pool-reviewers/pool-reviewers/board-lines.ts";
import type { GateLook } from "./missing.types.ts";
import type { Act, Case } from "./sweep.test.types.ts";
import { syncReviewerMissing } from "./sweep.ts";

const MINUTE = 60_000;
const NONE_LOADED = "reviewer on, but none loaded: restart the board";
const REFUSED = "reviewer on, but none loaded: no primary in host.json. Fix that, then restart the board";
const LOADS = "reviewer on, but none loaded: its gate loads now, so restart the board";
const ON = { reviewer: "atomic", drafts: false };

/** The deps of a pool whose loaded reviewer refuses as this host has no primary. */
const refusing = () => withReviewer("no primary in host.json");

/** The deps of a pool whose reviewer is loaded, refusing with `refusal` when there is one. */
async function withReviewer(refusal: string | null = null): Promise<Partial<PoolDependencies>> {
  const reviewer = createFakeReviewer(refusal);
  await reviewer.load();
  return { reviewer };
}

/** Each case of a board with nothing missing: a reviewer, the reviewer off, and drafts on. */
const nothingMissing = async (): Promise<Case[]> => [[ON, await withReviewer()], [{}, {}], [{ reviewer: "atomic", drafts: true }, {}]];

/** Sweeps the board of the case's `tickets` and `over` once, and asserts that it says, lists and shows nothing. */
async function assertQuiet([tickets, over]: Case): Promise<void> {
  const { sweepAt, signals, pool } = board(tickets, over);
  assert.equal(await said("reviewer on, but none loaded", () => sweepAt(0)), 0);
  assert.deepEqual(signals(), []);
  assert.equal(pool().claimWarning(), null);
}

/** A board on a test clock with `tickets` settings and `over` for deps: its context, another pool over it, and a sweep at a given minute. */
function board(tickets: Record<string, unknown>, over: Partial<PoolDependencies> = {}) {
  const clock = { ms: 0 };
  const fixture = poolFixture({ keys: [], tickets, now: () => clock.ms });
  const context = newPoolContext(fixture.store, fixture.deps(over));
  const answers: GateLook[] = [];
  const looks: number[] = [];
  const sweepAt = async (minute: number): Promise<void> => {
    clock.ms = minute * MINUTE;
    await syncReviewerMissing(context, async () => { looks.push(minute); return answers.shift() ?? { refusal: "no primary in host.json" }; });
  };
  const signals = () => loadSignals(fixture.settings.stateDir).filter(({ kind }) => kind === "reviewer-missing");
  return { fixture, context, answers, looks, sweepAt, signals, pool: () => fixture.restart(over) };
}

/** How many lines written to stderr while `act` runs say `words`. */
async function said(words: string, act: Act): Promise<number> {
  const written: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
  await thenRestore(act, () => { process.stderr.write = write; });
  return written.filter((line) => line.includes(words)).length;
}

/** Runs `act`, then `restore` whatever `act` did. */
async function thenRestore(act: Act, restore: Act): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

test("HEY-66: an activation with no reviewer and tickets.reviewer on is warned: the log line, the signal, the page's warning, and a state that is not on", async () => {
  const { context, sweepAt, signals, pool, looks } = board(ON);
  assert.equal(await said(`${NONE_LOADED} error=reviewer-missing`, () => sweepAt(0)), 1);
  assert.deepEqual(signals().map(({ reason, since, key }) => ({ reason, since, key })), [{ reason: NONE_LOADED, since: 0, key: null }]);
  assert.equal(pool().claimWarning(), NONE_LOADED);
  assert.equal(context.reviewerState, "off-required");
  assert.deepEqual(looks, [], "no gate refused, so none is looked at");
});

test("HEY-66: with reviews not required, a missing reviewer reads as none, and the page still warns", () => {
  const { fixture } = board(ON);
  const dependencies = fixture.deps({ settings: { ...fixture.settings, reviewerRequired: false } });
  assert.equal(newPoolContext(fixture.store, dependencies).reviewerState, "none");
  assert.equal(claimWarningOf(newPoolContext(fixture.store, dependencies)), NONE_LOADED);
});

test("HEY-66: the line is repeated once an hour, not each sweep, and the signal keeps the time it was first found", async () => {
  const { sweepAt, signals } = board(ON);
  assert.equal(await said(NONE_LOADED, async () => { await sweepAt(0); await sweepAt(1); await sweepAt(59); }), 1);
  assert.equal(await said(NONE_LOADED, () => sweepAt(60)), 1);
  assert.deepEqual(signals().map(({ since }) => since), [0]);
});

test("HEY-66: the board's signal sweep runs the source", async () => {
  const { context, signals } = board(ON);
  await said("", () => syncBoardSignals(context, SOURCES.filter(({ name }) => name === "reviewer missing")));
  assert.equal(signals().length, 1);
});

test("HEY-66: a refused gate keeps its refusal, and once it loads says once that a restart is all that is left", async () => {
  const { sweepAt, signals, answers, looks, pool } = board(ON, await refusing());
  assert.equal(await said(REFUSED, () => sweepAt(0)), 1);
  assert.equal(await said("reviewer on", () => sweepAt(30)), 0, "nothing is looked at or said inside the hour");
  answers.push({ refusal: null });
  assert.equal(await said(LOADS, () => sweepAt(60)), 1);
  assert.equal(await said("reviewer on", () => sweepAt(61)), 0);
  assert.deepEqual(signals().map(({ reason }) => reason), [LOADS]);
  assert.deepEqual(looks, [0, 60]);
  assert.equal(pool().claimWarning(), REFUSED, "a pool made now has its own record, from its own start");
});

test("HEY-66: the page's warning is the sentence the pool's own record holds", async () => {
  const { fixture } = board(ON, await refusing());
  const pool = fixture.restart(await refusing());
  assert.equal(pool.claimWarning(), REFUSED);
  assert.equal(pool.reviewerState(), "off-required");
});

test("HEY-66: a look that fails keeps the sentence, is said, and is tried again an hour later; a new refusal replaces the old one", async () => {
  const { sweepAt, signals, answers, looks } = board(ON, await refusing());
  answers.push({ failure: "timed out" });
  assert.equal(await said("could not be looked at again: timed out error=reviewer-gate-unread", () => sweepAt(0)), 1);
  assert.deepEqual(signals().map(({ reason }) => reason), [REFUSED]);
  answers.push({ refusal: "codex is missing" });
  await said("", () => sweepAt(60));
  assert.deepEqual(looks, [0, 60]);
  assert.deepEqual(signals().map(({ reason }) => reason), ["reviewer on, but none loaded: codex is missing. Fix that, then restart the board"]);
});

test("HEY-66: with a reviewer, with it off and with drafts on, nothing is said, listed or shown", async () => {
  const cases = await nothingMissing();
  for (const each of cases) await assertQuiet(each);
});

test("HEY-66: the first sweep of a board that has its reviewer again clears the signal the last one left", async () => {
  const broken = board(ON);
  await said("", () => broken.sweepAt(0));
  const mended = newPoolContext(broken.fixture.store, broken.fixture.deps(await withReviewer()));
  await syncReviewerMissing(mended);
  assert.deepEqual(broken.signals(), []);
});

test("HEY-66: a reviewer the activation did not give ends no review's hold, although reviews are not required", async () => {
  const { fixture } = board(ON);
  const context = newPoolContext(fixture.store, fixture.deps({ settings: { ...fixture.settings, reviewerRequired: false } }));
  const held = { "https://github.com/x/nbl-ui-netbox/pull/1": { review: { reason: "changes requested" } } } as unknown as Parameters<typeof writeHolds>[1];
  writeHolds(fixture.settings.stateDir, held);
  await endReviewHolds(context);
  assert.deepEqual(readHolds(fixture.settings.stateDir), held);
});
