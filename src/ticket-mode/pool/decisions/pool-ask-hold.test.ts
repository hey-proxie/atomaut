// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected; nothing is spawned
/**
 * HEY-404: #2830. A first run opened it, parked on a `session` ask whose output it needed before merge, and the arm bot queued it on the approval.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { askRefusal } from "../../merge-holds/person.ts";
import { sessionAnswerRoute } from "../../session-asks/session-answers.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";

const NAME = herdrName("NBF-1");
const REPO = "hey-proxie/atomaut";
const ASK = "On agents: run the comparison and send back the whole output";
const T0 = Date.parse("2026-12-25T15:00:00Z");
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** NBF-1 in its first run, which opened an approved, green, queued pull request the board knows through `opened` alone, and then wrote `outcome`. */
async function firstRun() {
  let clock = T0;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 2830, { head: "h1", settled: true });
  const made = poolFixture({ now: () => clock });
  const pool = made.restart({ codeHost: host });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, opened: [{ repo: "atomaut", url }] })) });
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  const pass = async () => { clock += 60_000; await pool.tick(); await flush(); await pool.tick(); await flush(); };
  const write = async (outcome: Record<string, unknown>) => {
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
    made.status.set(NAME, "idle");
    await pass();
  };
  const answer = (result: string) => sessionAnswerRoute({ stateDir: made.settings.stateDir, now: () => clock, queue: made.store.get }, { method: "POST", path: "/api/session-asks/NBF-1/answer", body: { ask: ASK, result } })!;
  return { ...made, pool, host, url, write, pass, answer, holds: () => host.queues.holds.splice(0) };
}

test("HEY-404: a first run parked on an ask has its queued pull request taken out, and it is let back once the answer is in and the run has ended ready-pr", async () => {
  const run = await firstRun();
  await run.write({ kind: "working", reason: "needs the proof", waitingOn: [{ session: ASK, escalation: "outward" }], until: "2026-12-25T18:00:00Z" });
  await run.pass();
  assert.deepEqual(run.holds(), [{ url: run.url, on: true }], "held once, and not asked again on a steady board");
  assert.match(String(askRefusal(run.settings.stateDir, run.url)), /until NBF-1's ask is answered: On agents: run the comparison/, "so the arm bot is not asked");
  assert.equal(run.answer("the same output")[0], 200);
  await run.pass();
  await run.pass();
  assert.deepEqual(run.holds(), [], "the answer alone lifts nothing");
  run.status.set(NAME, "working");
  await run.pass();
  await run.write({ kind: "ready-pr", prs: [{ repo: "atomaut", url: run.url }], reason: "the output is in the body" });
  await run.pass();
  assert.deepEqual(run.holds(), [{ url: run.url, on: false }]);
  assert.equal(askRefusal(run.settings.stateDir, run.url), null, "the arm bot may be asked again");
});

test("HEY-404: on a board with no reviewer too, a push after the answer lets the pull request back while the run goes on", async () => {
  const run = await firstRun();
  await run.write({ kind: "working", reason: "needs the proof", waitingOn: [{ session: ASK, escalation: "outward" }], until: "2026-12-25T18:00:00Z" });
  await run.pool.startGreenReviewers();
  assert.equal(run.answer("the same output")[0], 200);
  await run.pool.startGreenReviewers();
  assert.deepEqual(run.holds(), [{ url: run.url, on: true }], "held, and the answer alone lifts nothing");
  run.host.pullAt(run.url)!.head = "h2";
  await run.pool.startGreenReviewers();
  await flush();
  assert.deepEqual(run.holds(), [{ url: run.url, on: false }]);
  assert.equal(run.entry("NBF-1").phase, "running");
});

test("HEY-404: an ask marked as not concerning the pull request does not hold it", async () => {
  const run = await firstRun();
  await run.write({ kind: "working", reason: "an after-merge step", waitingOn: [{ session: ASK, escalation: "outward", holdsMerge: false }], until: "2026-12-25T18:00:00Z" });
  await run.pass();
  assert.deepEqual(run.holds(), []);
  assert.equal(run.entry("NBF-1").working?.waits?.length, 1, "the wait is read, so the run is parked");
});
