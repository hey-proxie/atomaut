// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker and the clock are all injected; nothing is spawned
/** HEY-353: a merged pull request that was one part of a plan step queued nothing. Every test runs the real pool over the contract's in-memory tracker and code host, through `refreshTracker`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logged, run, seedMerged, world, type World } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import { queueOnChoice } from "../../queue/queue-rechoose.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";

const [FIRST, SECOND, THIRD] = [1, 2, 3].map((n) => `https://github.com/a11ign/agent-org/pull/188${n}`);
const RECORD = [1, 2, 3].map((step) => ({ step, of: 4, prs: [] }));
const body = (partial: string, partOf?: number): string => `Refs NBF-1\n\nPartial: ${partial}\n${partOf === undefined ? "" : `Part-of: step ${partOf} of 4\n`}`;

/** A world whose run has the steps `steps` recorded and finished on `bodies`, swept once. */
async function swept(bodies: Readonly<Record<string, string>>, steps: typeof RECORD = []): Promise<World> {
  const made = world();
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), steps }] });
  mergedOn(made, bodies);
  await made.pool.refreshTracker();
  return made;
}

/** In the world `made`, NBF-1's run finished on `bodies`, each merged under its address, on top of what the run holds. */
function mergedOn(made: World, bodies: Readonly<Record<string, string>>): void {
  const urls = Object.keys(bodies);
  for (const url of urls) {
    seedMerged(made.codeHost, url, bodies[url]);
    made.tracker.linkPull("NBF-1", url, "merged");
  }
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), phase: "finished", finishedAt: 100, outcome: { kind: "ready-pr", prs: urls.map((url) => ({ repo: "agent-org", url })) } }] });
}

test("HEY-353: one sweep queues step 4 again after its first part, with the record unchanged", async () => {
  const made = world();
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), steps: RECORD }] });
  mergedOn(made, { [FIRST]: body("step 3 of 4", 4) });
  const lines = await logged(() => made.pool.refreshTracker());
  assert.deepEqual([run(made).phase, run(made).steps, run(made).continues], ["queued", RECORD, { remains: "step 3 of 4", prs: [FIRST], part: { step: 4, of: 4 } }]);
  assert.ok(lines.some((line) => line.includes("NBF-1: part of step 4 of 4 merged; step 4 queued again")), lines.join(""));
});

test("HEY-353: a first part of step 1, with no record, queues step 1 again", async () => {
  const made = await swept({ [FIRST]: body("step 0 of 4", 1) });
  assert.deepEqual([run(made).phase, run(made).steps, run(made).continues?.part], ["queued", [], { step: 1, of: 4 }]);
});

test("HEY-353: after two parts, the step that finishes lists every pull request and queues the next", async () => {
  const made = await swept({ [FIRST]: body("step 1 of 4", 2) }, RECORD.slice(0, 1));
  mergedOn(made, { [SECOND]: body("step 1 of 4", 2) });
  await made.pool.refreshTracker();
  assert.deepEqual(run(made).continues?.prs, [FIRST, SECOND]);
  mergedOn(made, { [THIRD]: body("step 2 of 4") });
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).phase, run(made).continues, run(made).steps?.at(-1)], ["queued", undefined, { step: 2, of: 4, prs: [FIRST, SECOND, THIRD] }]);
  assert.equal(reasonOf(run(made)).line, "step 2 of 4 merged; step 3 queued");
});

test("HEY-353: a further part that reports an earlier part's pull request again queues nothing, and a person still can", async () => {
  const made = await swept({ [FIRST]: body("step 3 of 4", 4) }, RECORD);
  mergedOn(made, { [FIRST]: body("step 3 of 4", 4) });
  await made.pool.refreshTracker();
  assert.equal(run(made).phase, "finished");
  assert.match(reasonOf(run(made)).line ?? "", /No new pull request of step 4 merged, so nothing was queued/);
  const { choices } = queueOnChoice(made.store.get(), { tickets: [run(made).ticket], choice: run(made), now: 100, planFirst: null });
  assert.deepEqual([choices[0].outcome, choices[0].step], ["next-step", { step: 4, of: 4 }]);
});

test("HEY-353: the same body without `Part-of:` still queues nothing and reads as stalled", async () => {
  const made = await swept({ [FIRST]: body("step 3 of 4") }, RECORD);
  assert.equal(run(made).phase, "finished");
  assert.match(reasonOf(run(made)).line ?? "", /Step 3 is not after step 3: nothing was queued/);
});

test("HEY-353: two merged parts of step 1 queue step 1 again, and the ticket is not completed", async () => {
  const made = await swept({ [FIRST]: body("step 0 of 4", 1), [SECOND]: body("step 0 of 4", 1) });
  const continues = run(made).continues;
  assert.deepEqual([run(made).phase, continues?.prs], ["queued", [FIRST, SECOND]]);
  const assigned = await made.tracker.assigned();
  assert.notEqual(assigned.find(({ key }) => key === "NBF-1")?.statusType, "completed");
});

test("HEY-353: a person's Queue gives the run the sweep gives", async () => {
  const made = world();
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), steps: RECORD }] });
  mergedOn(made, { [FIRST]: body("step 3 of 4", 4) });
  const finished = { ...run(made), partial: "step 3 of 4", pullStates: { [FIRST]: "merged" as const }, declared: { kind: "partial" as const, remains: "step 3 of 4", partOf: { step: 4, of: 4 }, urls: [FIRST] } };
  const { queue, choices } = queueOnChoice({ ...made.store.get(), entries: [finished] }, { tickets: [finished.ticket], choice: finished, now: 100, planFirst: null });
  await made.pool.refreshTracker();
  const [asked] = queue.entries;
  assert.deepEqual([asked.phase, asked.steps, asked.continues], [run(made).phase, run(made).steps, run(made).continues]);
  assert.deepEqual([choices[0].outcome, choices[0].step], ["next-step", { step: 4, of: 4 }]);
});

test("HEY-353: the further part's brief says what merged and how to end", async () => {
  const made = await swept({ [FIRST]: body("step 3 of 4", 4) }, RECORD);
  await made.pool.tick();
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), "brief.md"), "utf8");
  for (const said of ["A further part of step 4 of 4", `- ${FIRST}`, "`Part-of: step 4 of 4`"]) assert.ok(brief.includes(said), `the brief says: ${said}`);
  assert.ok(!brief.includes("A person queued this run"), "it is not the section of a run a person queued");
});
