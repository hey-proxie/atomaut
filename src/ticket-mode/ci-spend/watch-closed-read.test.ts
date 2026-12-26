// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker, the code host and the clock are injected; nothing is spawned
/**
 * HEY-201: once every pull request of a finished run has merged, the sweep reads the ticket's CI once more (the closing read), and then only while a workflow run is not completed, for a day. The board is `watch.test.support.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchCiKey } from "../../plugins/fakes/checks/code-host-ci.ts";
import { CLOSING_READS_MS, FINISHED_READ_MS, FIRST_READS_PER_SWEEP } from "./watch.ts";
import { ciViewOf } from "./view.ts";
import { runsOf } from "./store.ts";
import { board, BRANCH, job, KEY, MINUTE, REPOSITORY, run } from "./watch.test.support.ts";

test("HEY-201: a workflow run still going when the pull request merges is read once it completes, and the ticket is then left", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)], { status: "in_progress" })] });
  await rig.sweep();
  assert.equal(runsOf(rig.store.get(), KEY)[0]?.status, "in_progress");
  rig.merged();
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(1, [job(["ubuntu-latest"], 4)])]);
  await rig.sweep();
  assert.equal(runsOf(rig.store.get(), KEY)[0]?.status, "completed");
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 0)?.ticket.weighted, 4, "its jobs are counted");
  const asked = rig.fake.branchCi.asked.length;
  rig.advance(2 * FINISHED_READ_MS);
  await rig.sweep();
  rig.advance(2 * FINISHED_READ_MS);
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, asked, "nothing more is asked");
});

test("HEY-201: a workflow run that started in the quiet time before the merge is read at once after it", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)])] });
  await rig.sweep();
  rig.push(2, [job(["ubuntu-latest"], 3)]);
  rig.merged();
  await rig.sweep();
  assert.deepEqual(runsOf(rig.store.get(), KEY).map(({ id }) => id).toSorted((a, b) => a - b), [1, 2], "read within the quiet time, with no wait for it");
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 0)?.ticket.weighted, 4);
});

test("HEY-201: a run that never completes is read for a day after the merge, then left", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)], { status: "queued" })] });
  await rig.sweep();
  rig.merged();
  await rig.sweep();
  const closed = rig.record()!.closedReadAt!;
  assert.ok(closed > 0, "the closing read is recorded");
  const asked = rig.fake.branchCi.asked.length;
  rig.advance(CLOSING_READS_MS - 2 * MINUTE);
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, asked + 1, "still asked about before the day is out");
  rig.advance(3 * MINUTE);
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, asked + 1, "not asked once the day has passed");
});

test("HEY-201: a ticket whose pull requests merged is counted but not warned or held", async () => {
  const rig = await board({ budget: 10, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)], { status: "in_progress" })] });
  await rig.sweep();
  rig.merged();
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(1, [job(["macos-14"], 5)])]);
  await rig.sweep();
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.ticket.weighted, 50, "5 macOS minutes are over the budget of 10");
  assert.equal(rig.record()?.warned, undefined);
  assert.equal(rig.record()?.held, undefined);
});

test("HEY-201: a merged ticket the board never counted is not read", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)])] });
  rig.store.set({ ...rig.store.get(), ciSpend: {} });
  rig.merged();
  const asked = rig.fake.branchCi.asked.length;
  await rig.sweep();
  assert.equal(rig.record(), undefined);
  assert.equal(rig.fake.branchCi.asked.length, asked);
});

test("HEY-201: a closing read the code host could not answer is made again after the quiet time, not every sweep", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)], { status: "in_progress" })] });
  await rig.sweep();
  rig.advance(MINUTE);
  rig.merged();
  const answer = rig.fake.branchCi.runs.get(branchCiKey(REPOSITORY, BRANCH))!;
  rig.fake.branchCi.runs.delete(branchCiKey(REPOSITORY, BRANCH));
  await rig.sweep();
  assert.equal(rig.record()?.closedReadAt, undefined, "a failed read sets nothing");
  const failed = rig.fake.branchCi.asked.length;
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, failed, "a read that fails is not asked again at once");
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), answer);
  rig.advance(FINISHED_READ_MS);
  await rig.sweep();
  assert.ok(rig.record()?.closedReadAt !== undefined, "it is asked again after the quiet time");
});

test("HEY-201: closing reads do not take the first-read slots of a live run", async () => {
  const rig = await board({ budget: 0, runs: [run(1, [job(["ubuntu-latest"], 1)])] });
  const live = rig.entry(KEY);
  const url = `https://github.com/${REPOSITORY}/pull/1`;
  const merged = (n: number) => ({ ...live, ticket: { ...live.ticket, key: `OLD-${n}`, branch: `old-${n}` }, phase: "finished" as const, workspace: undefined, pane: undefined, outcome: { kind: "ready-pr" as const, prs: [{ repo: "nbl-ui-netbox", url }] }, pullStates: { [url]: "merged" as const } });
  const old = Array.from({ length: FIRST_READS_PER_SWEEP }, (_, n) => merged(n));
  const ciSpend = Object.fromEntries(old.map((entry) => [entry.ticket.key, { runs: {}, readAt: 0 }]));
  rig.store.set({ ...rig.store.get(), entries: [...old, live], ciSpend });
  await rig.sweep();
  const branches = rig.fake.branchCi.asked.map(({ branch }) => branch);
  assert.ok(branches.includes(BRANCH), "the live run is read in the first sweep");
  assert.equal(branches.length, FIRST_READS_PER_SWEEP, "and the limit still holds");
});
