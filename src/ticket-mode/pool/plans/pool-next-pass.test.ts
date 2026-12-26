// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker and the clock are all injected; nothing is spawned
/** HEY-301: a plan step that repeats stopped after every merged pass. Every test runs the real pool over the contract's in-memory tracker and code host, through `refreshTracker`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CLOSED_PULLS_DIR } from "../../brief-text/closed-work.ts";
import { logged, run, seedMerged, seedPullAt, world, type World } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import { logOf } from "../../queue/run-log.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";

const EARLIER = "https://github.com/a11ign/agent-org/pull/1884";
const OWN = "https://github.com/a11ign/agent-org/pull/1885";
const words = (pass: number): string => `pass ${pass} of step 3 (repeats): keep measuring`;

test("HEY-301: one sweep queues the next pass of a merged one, and its worker's brief says how to end it", async () => {
  const made = world();
  mergedPass(made);
  const lines = await logged(() => made.pool.refreshTracker());
  assert.deepEqual([run(made).phase, run(made).continues], ["queued", { remains: words(3), prs: [EARLIER, OWN] }]);
  assert.ok(lines.some((line) => line.includes("NBF-1: pass 2 of step 3 merged; pass 3 queued")), lines.join(""));
  assert.equal(logOf(made.store.get(), "NBF-1").some((event) => event.kind === "requeued" && event.why === "next-pass"), true);
  await made.pool.tick();
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), "brief.md"), "utf8");
  for (const said of ["pass 3 of step 3", `- ${EARLIER}`, `- ${OWN}`, "Do ONE pass only", "`Partial: pass 3 of step 3 (repeats): <what remains>`", "`Partial: step 3 of <M>`", "`Closes NBF-1`", "Three passes in a row"]) {
    assert.ok(brief.includes(said), `the brief says: ${said}`);
  }
});

test("HEY-301: an earlier pass's merged pull request does not decide the new pass's declaration", async () => {
  const made = world();
  mergedPass(made);
  seedMerged(made.codeHost, EARLIER, "Closes NBF-1");
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).phase, run(made).continues?.remains], ["queued", words(3)]);
});

test("HEY-301: a merged `step 3 of 4` ends the loop and queues step 4 with every pass's pull request on step 3", async () => {
  const made = world();
  mergedPass(made, "step 3 of 4: the docs remain");
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).phase, run(made).continues, run(made).steps?.at(-1)], ["queued", undefined, { step: 3, of: 4, prs: [EARLIER, OWN] }]);
});

test("HEY-301: a merged pass that declares Closes queues nothing", async () => {
  const made = world();
  mergedPass(made);
  seedMerged(made.codeHost, OWN, "Closes NBF-1");
  await made.pool.refreshTracker();
  assert.equal(run(made).phase, "finished");
});

test("HEY-301: a pass whose pull request a person closed has its work kept before the next pass replaces its run", async () => {
  const made = world();
  mergedPass(made);
  seedPullAt(made.codeHost, OWN, { body: `Refs NBF-1\n\nPartial: ${words(2)}\n`, state: "closed" });
  made.tracker.linkPull("NBF-1", OWN, "closed");
  await made.pool.refreshTracker();
  assert.equal(run(made).phase, "queued");
  const closedDirectory = join(ticketDirectory(made.settings, "NBF-1"), CLOSED_PULLS_DIR);
  assert.equal(existsSync(closedDirectory), true);
});

test("HEY-301: canceling the ticket stops a queued pass, and Done alone does not", async () => {
  const canceled = await startedAfter("Canceled");
  assert.deepEqual(canceled.store.get().entries, []);
  const done = await startedAfter("Done");
  assert.equal(done.store.get().entries.length, 1);
});

test("HEY-301: the brief of a crashed pass that a person retries is the pass's brief", async () => {
  const made = world();
  mergedPass(made);
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), outcome: { kind: "no-outcome" } }] });
  await made.pool.retry!("NBF-1");
  await made.pool.tick();
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), "brief.md"), "utf8");
  for (const said of ["pass 2 of step 3", `- ${EARLIER}`, "Do ONE pass only"]) assert.ok(brief.includes(said), `the brief says: ${said}`);
});

test("HEY-301: a crashed run for what remains, retried, is dropped for a Canceled ticket and not for a Done one", async () => {
  const canceled = await retriedRemainderStartedAfter("Canceled");
  assert.deepEqual(canceled.store.get().entries, []);
  const done = await retriedRemainderStartedAfter("Done");
  assert.equal(done.store.get().entries.length, 1);
});

/** The world whose crashed run for what remains a person retried, with its ticket then moved to the state named `state`, after one tick. */
async function retriedRemainderStartedAfter(state: "Canceled" | "Done"): Promise<World> {
  const made = world();
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), phase: "finished", finishedAt: 100, outcome: { kind: "no-outcome" }, continues: { prs: [EARLIER], remains: "the docs remain" } }] });
  await made.pool.retry!("NBF-1");
  await made.tracker.setState!("NBF-1", state);
  await made.pool.tick();
  return made;
}

/** The world whose next pass is queued, with its ticket then moved to the state named `state`, after one tick. */
async function startedAfter(state: "Canceled" | "Done"): Promise<World> {
  const made = world();
  mergedPass(made);
  await made.pool.refreshTracker();
  await made.tracker.setState!("NBF-1", state);
  await made.pool.tick();
  return made;
}

/** In the world `made`, NBF-1's pass 2 of step 3 of 4, finished on a pull request that merged with `partial`, after pass 1. */
function mergedPass(made: World, partial = words(2)): void {
  const [entry] = made.store.get().entries;
  seedMerged(made.codeHost, EARLIER, `Refs NBF-1\n\nPartial: ${words(1)}\n`);
  seedMerged(made.codeHost, OWN, `Refs NBF-1\n\nPartial: ${partial}\n`);
  made.store.set({ ...made.store.get(), entries: [{ ...entry, phase: "finished", finishedAt: 100, steps: [{ step: 1, of: 4, prs: [] }, { step: 2, of: 4, prs: [] }],
    continues: { prs: [EARLIER], remains: words(2) }, outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: OWN }], partial } }] });
  made.tracker.linkPull("NBF-1", EARLIER, "merged");
  made.tracker.linkPull("NBF-1", OWN, "merged");
}
