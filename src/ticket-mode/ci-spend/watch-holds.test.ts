// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker, the code host and the clock are injected; the one file written is a host file in a temporary folder
/**
 * HEY-122: the CI hold is for new CI only and at most one in half an hour, a run in public repositories is warned and never held, and the budget is read from the host file on every sweep. The board is `watch.test.support.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MergeFlow } from "../../plugins/contracts/code-host.ts";
import { branchCiKey } from "../../plugins/fakes/code-host-ci.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { ciViewOf } from "./view.ts";
import { HOLD_GAP_MS, holdReason, warnPrompt } from "./budget.ts";
import { board, BRANCH, job, KEY, MINUTE, REPOSITORY, run, startedAt, T0 } from "./watch.test.support.ts";

const OTHER = "a11ign/other";

type Rig = Awaited<ReturnType<typeof board>>;

/** A run `id` of `minutes` macOS minutes created before the ticket's history was read: what a backfill brings. */
const old = (id: number, minutes: number) => run(id, [job(["macos-14"], minutes)], { createdAt: new Date(T0 - 60 * MINUTE).toISOString() });

/** The entry of `rig` is running and the board has stopped and held nothing. */
const neverHeld = (rig: Rig) => {
  assert.deepEqual([rig.closes().length, rig.entry(KEY).phase, rig.entry(KEY).ciHold], [0, "running", undefined]);
};

/** `rig` reads, half an hour on, the old run `id`, which brings the ticket to `total` and holds nothing. */
async function readsLate(rig: Rig, id: number, total: number) {
  rig.advance(HOLD_GAP_MS);
  rig.listRuns(old(id, 1));
  await rig.sweep();
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.ticket.weighted, total);
  neverHeld(rig);
}

test("HEY-122: a backfill crossing several multiples holds nothing: old runs read after the history raise the total and stop no run", async () => {
  const rig = await board({ budget: 10, runs: [old(1, 1)] });
  await rig.sweep();
  assert.equal(rig.record()?.historyReadAt, rig.clock());
  for (const [id, total] of [[2, 20], [3, 30], [4, 40]] as const) await readsLate(rig, id, total);
  assert.deepEqual([rig.record()?.held, rig.record()?.heldAt], [4, undefined], "the multiple the old runs reached is taken as held, with no hold");
  assert.equal(rig.prompts().length, 1, "the worker is warned, once");
  rig.push(5, [job(["ubuntu-latest"], 1)]);
  await rig.sweep();
  neverHeld(rig);
  rig.push(6, [job(["macos-14"], 1)]);
  await rig.sweep();
  assert.equal(rig.closes().length, 1, "new CI past a further whole budget holds");
  assert.equal(rig.entry(KEY).ciHold?.reason, holdReason(51, 10, 5));
});

test("HEY-122: a ticket that crosses multiples before its first full read is warned only, and is baselined when the read completes", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 3)])] });
  worksInTwo(rig);
  await rig.sweep();
  neverHeld(rig);
  assert.deepEqual([rig.record()?.warned, rig.record()?.held, rig.record()?.historyReadAt], [30, undefined, undefined], "one repository did not answer");
  assert.equal(rig.prompts().length, 1);
  rig.advance(HOLD_GAP_MS);
  rig.fake.branchCi.runs.set(branchCiKey(OTHER, BRANCH), []);
  await rig.sweep();
  neverHeld(rig);
  assert.deepEqual([rig.record()?.held, rig.record()?.historyReadAt], [3, rig.clock()]);
  assert.equal(rig.prompts().length, 1);
});

test("HEY-122: one ticket is held at most once in half an hour, whatever multiple its new runs reach", async () => {
  const rig = await board({ budget: 10 });
  await rig.sweep();
  rig.push(1, [job(["macos-14"], 2)]);
  await rig.sweep();
  assert.equal(rig.closes().length, 1);
  const heldAt = rig.record()!.heldAt!;
  await rig.resumed();
  rig.push(2, [job(["macos-14"], 3)]);
  await rig.sweep();
  assert.deepEqual([rig.closes().length, rig.record()?.held], [1, 2], "five times the budget, a few minutes after the hold");
  rig.advance(heldAt + HOLD_GAP_MS - rig.clock());
  await rig.sweep();
  assert.deepEqual([rig.closes().length, rig.record()?.held, rig.record()?.heldAt], [2, 5, rig.clock()]);
});

/** Put or take away, as `talk` says, the person talking to every run of `rig`. */
const talking = (rig: Rig, { talk }: Readonly<{ talk: boolean }>) => rig.store.set({ ...rig.store.get(), entries: rig.store.get().entries.map((entry) => ({ ...entry, talk })) });

/** Have the run of `rig` work in a second repository beside its own. */
const worksInTwo = (rig: Rig) => rig.store.set({ ...rig.store.get(), entries: rig.store.get().entries.map((entry) => ({ ...entry, repos: ["nbl-ui-netbox", OTHER] })) });

const PUBLIC = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };
const PRIVATE = { ...PUBLIC, private: true };

/** A board made with `options` whose ticket pushes to 25 weighted minutes of a budget of 10 after its history was read, with the code host saying of each repository what `flows` does. */
async function pushedPastTwice(flows: Readonly<Record<string, MergeFlow>>, options: Parameters<typeof board>[0] = {}) {
  const rig = await board({ budget: 10, ...options });
  for (const [repository, flow] of Object.entries(flows)) rig.fake.seedMergeFlow(repository, flow);
  await rig.sweep();
  rig.push(1, [job(["macos-14"], 2), job(["ubuntu-latest"], 5)]);
  return rig;
}

const visibilityReads = (rig: Rig) => rig.fake.calls.filter((call) => call.startsWith("readMergeFlow")).length;

test("HEY-122: a public repository warns only: the worker is told once, of no hold, and its run is never stopped", async () => {
  const rig = await pushedPastTwice({ [REPOSITORY]: PUBLIC });
  await rig.sweep();
  rig.push(2, [job(["macos-14"], 3)]);
  await rig.sweep();
  neverHeld(rig);
  assert.deepEqual(rig.prompts().map((args) => args.at(-1)), [warnPrompt(25, 10, { advisory: true })]);
  assert.ok(!warnPrompt(25, 10, { advisory: true }).includes("holds this run"));
  assert.deepEqual([rig.record()?.advisory, rig.record()?.held], [true, undefined]);
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.state, "over", "the card claims no hold");
  assert.equal(visibilityReads(rig), 1, "an answer is kept");
});

test("HEY-122: a private repository, and one the code host cannot say of, hold the run; an unknown answer is asked again", async () => {
  const answered = await pushedPastTwice({ [REPOSITORY]: PRIVATE });
  await answered.sweep();
  assert.equal(answered.closes().length, 1);
  const unknown = await pushedPastTwice({});
  talking(unknown, { talk: true });
  await unknown.sweep();
  const asked = visibilityReads(unknown);
  await unknown.sweep();
  assert.equal(visibilityReads(unknown), asked + 1);
  talking(unknown, { talk: false });
  await unknown.sweep();
  assert.equal(unknown.closes().length, 1);
  assert.equal(unknown.record()?.advisory, undefined);
});

test("HEY-122: a run working in a public and a private repository is held", async () => {
  const rig = await pushedPastTwice({ [REPOSITORY]: PUBLIC, [OTHER]: PRIVATE });
  worksInTwo(rig);
  rig.fake.branchCi.runs.set(branchCiKey(OTHER, BRANCH), []);
  await rig.sweep();
  assert.equal(rig.closes().length, 1);
});

/** A host file holding `tickets`, in a folder of the test's own, and the write that replaces them. */
function hostFileWith(tickets: Record<string, unknown>) {
  const path = join(tmpDir("ci-host-"), "host.json");
  const write = (next: Record<string, unknown>) => writeFileSync(path, JSON.stringify({ tickets: next }));
  write(tickets);
  return { path, write };
}

test("HEY-122: tickets.ciHoldPublic in the host file holds a public repository's run", async () => {
  const host = hostFileWith({ ciBudgetMinutes: 10, ciHoldPublic: true });
  const rig = await pushedPastTwice({ [REPOSITORY]: PUBLIC }, { hostFile: host.path });
  await rig.sweep();
  assert.equal(rig.closes().length, 1);
  assert.equal(rig.record()?.advisory, undefined);
});

/** What `work` writes to stderr, where the board's log goes. */
async function logged(work: () => Promise<void>): Promise<string> {
  const written: string[] = [];
  const restore = captureStderr(written);
  return work().finally(restore).then(() => written.join(""));
}

/** Hold in `written` what is written to stderr until the function returned is called. */
function captureStderr(written: string[]): () => void {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("HEY-122: a changed budget takes effect on the next sweep without restart", async () => {
  const host = hostFileWith({ ciBudgetMinutes: 1000 });
  const rig = await board({ budget: 300, hostFile: host.path });
  await rig.sweep();
  assert.equal(rig.store.get().ciBudget, 1000, "the host file's, not the one the board started with");
  rig.push(1, [job(["macos-14"], 70)]);
  await rig.sweep();
  neverHeld(rig);
  assert.equal(rig.prompts().length, 0, "700 of 1000");

  host.write({ ciBudgetMinutes: 300 });
  await rig.sweep();
  assert.equal(rig.store.get().ciBudget, 300);
  assert.equal(rig.closes().length, 1, "700 is over twice 300, and the push is new");
});

test("HEY-122: a bad value in the host file keeps the last good budget, and is said once", async () => {
  const host = hostFileWith({ ciBudgetMinutes: 1000 });
  const rig = await board({ budget: 300, hostFile: host.path });
  await rig.sweep();
  rig.push(1, [job(["macos-14"], 70)]);
  host.write({ ciBudgetMinutes: -1 });
  const log = await logged(async () => {
    await rig.sweep();
    await rig.sweep();
  });
  assert.equal(rig.store.get().ciBudget, 1000);
  neverHeld(rig);
  assert.equal(log.split("was not read for the CI budget").length - 1, 1);
  assert.match(log, /tickets\.ciBudgetMinutes.*must be a whole number/);
});

test("HEY-122: a budget raised in the host file lifts a hold that is due, at the next sweep", async () => {
  const host = hostFileWith({ ciBudgetMinutes: 300 });
  const rig = await board({ budget: 300, hostFile: host.path });
  await rig.sweep();
  talking(rig, { talk: true });
  rig.push(1, [job(["macos-14"], 70)]);
  await rig.sweep();
  assert.equal(rig.closes().length, 0, "a person is talking to it, so the hold waits");
  host.write({ ciBudgetMinutes: 1000 });
  talking(rig, { talk: false });
  await rig.sweep();
  neverHeld(rig);
  assert.equal(rig.store.get().ciBudget, 1000);
});

test("HEY-122: old runs read late hold nothing when they arrive with a small new run", async () => {
  const rig = await board({ budget: 10, runs: [old(1, 1)] });
  await rig.sweep();
  rig.push(2, [job(["ubuntu-latest"], 1)]);
  rig.listRuns(old(3, 5));
  await rig.sweep();
  neverHeld(rig);
  assert.deepEqual([ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.ticket.weighted, rig.record()?.held], [61, 6]);
});

/** `rig`'s code host answers that its repository is private, after running `meanwhile`: what happens on the board while the visibility is being asked. */
function answersAfter(rig: Rig, meanwhile: () => void) {
  rig.fake.seedMergeFlow(REPOSITORY, PRIVATE);
  const read = rig.fake.readMergeFlow!.bind(rig.fake);
  const readMergeFlow: typeof read = async (repository) => {
    meanwhile();
    return read(repository);
  };
  Object.assign(rig.fake, { readMergeFlow });
}

test("HEY-122: a person who begins to talk to a run while its visibility is asked keeps its workspace", async () => {
  const rig = await board({ budget: 10 });
  await rig.sweep();
  answersAfter(rig, () => talking(rig, { talk: true }));
  rig.push(1, [job(["macos-14"], 3)]);
  await rig.sweep();
  neverHeld(rig);
  assert.equal(rig.prompts().length, 0);
});

/** How many times the queue of `rig` is written by `work`. */
async function writesOf(rig: Rig, work: () => Promise<void>): Promise<number> {
  const { set } = rig.store;
  let writes = 0;
  const counting: typeof set = (next) => {
    writes += 1;
    set(next);
  };
  Object.assign(rig.store, { set: counting });
  await work();
  return writes;
}

test("HEY-122: a sweep that finds nothing changed does not write the queue, for a run past its budget", async () => {
  const rig = await pushedPastTwice({ [REPOSITORY]: PUBLIC });
  await rig.sweep();
  assert.equal(await writesOf(rig, rig.sweep), 0);
});

/** `rig`'s code host lists `only` as the whole of the branch's runs, and the board sweeps. */
async function sweepsOver(rig: Rig, only: ReturnType<typeof run>) {
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [only]);
  await rig.sweep();
}

test("HEY-122: a re-run's jobs are new CI and hold the ticket, though its run keeps the time it was created", async () => {
  const first = old(1, 1);
  const rig = await board({ budget: 10, runs: [first] });
  await rig.sweep();
  rig.advance(MINUTE);
  await sweepsOver(rig, { ...first, status: "in_progress" });
  neverHeld(rig);
  const again = startedAt(job(["macos-14"], 7), new Date(rig.clock()).toISOString());
  rig.advance(7 * MINUTE);
  await sweepsOver(rig, { ...first, jobs: [...first.jobs, again] });
  assert.equal(rig.closes().length, 1);
  assert.equal(rig.entry(KEY).ciHold?.reason, holdReason(80, 10, 8));
});

test("HEY-122: a repository that cannot be named leaves the history unread, so new CI in the others warns and holds nothing", async () => {
  const rig = await board({ budget: 10 });
  rig.store.set({ ...rig.store.get(), entries: rig.store.get().entries.map((entry) => ({ ...entry, repos: ["nbl-ui-netbox", "a-clone-the-board-has-none-of"] })) });
  await rig.sweep();
  rig.push(1, [job(["macos-14"], 3)]);
  await rig.sweep();
  neverHeld(rig);
  assert.deepEqual([rig.record()?.warned, rig.record()?.historyReadAt, rig.prompts().length], [30, undefined, 1]);
});
