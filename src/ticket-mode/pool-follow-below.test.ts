// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the sweep over the fake code host: a hand-made stack is seeded in memory, and a branch is brought up to date only through the fake's `updateBranch`
/** HEY-89: the members of a stack the board holds no record of follow the branch of the open member below them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost, fakePullUrl } from "../plugins/fakes/code-host.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "./pool-context.ts";
import { retargetStacked } from "./pool-tracker.ts";
import { poolFixture } from "./pool-fixture.ts";
import { finishedWith } from "./kept-pulls-fixture.ts";
import { replace } from "./queue/queue-entries-and-outcomes.ts";

const REPOSITORY = "a11ign/agent-org";
const BOTTOM = fakePullUrl(REPOSITORY, 1);
const NEXT = fakePullUrl(REPOSITORY, 2);
const TOP = fakePullUrl(REPOSITORY, 3);
const BOTTOM_BRANCH = "a11-1-the-bottom-member";
const NEXT_BRANCH = "a11-2-the-next-member";
const TOP_BRANCH = "a11-3-the-top-member";
const NEXT_HEAD = "b".repeat(40);
const TOP_HEAD = "c".repeat(40);
const PUSHED_HEAD = "d".repeat(40);
const MERGED_HEAD = "e".repeat(40);
const REFUSAL = "expected head sha didn't match";
const REFUSED_NOTE = `#3 could not be brought up to date with #2's branch: ${REFUSAL}; agent-org tries again`;
const CONFLICT_LEAD = "#3 conflicts with #2's branch after it moved";
const CAPPED_NOTE = `${CONFLICT_LEAD}, and the conflict rounds are used up: Respond to review starts another`;

/** A finished run of `key` on `branch` holding `url`, with no record of any stack, and `over` laid on it. */
const finishedRun = ({ key, branch, url }: Readonly<{ key: string; branch: string; url: string }>, over: Record<string, unknown> = {}): Entry => ({
  ticket: { key, branch }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: "open" }, ...over,
}) as unknown as Entry;

/** A run at the round cap whose last conflict round was started against the pushed head of the middle member's branch, recorded as the watch records a base: the commit alone. */
const AT_CAP = { rounds: 3, conflictBase: { [TOP]: PUSHED_HEAD } };

type World = Readonly<{ bottom?: "open" | "merged"; next?: Record<string, unknown>; top?: Record<string, unknown> }>;

/** A world with #1 still open and `over` laid on it, whose members are up to date, after which #2 is pushed to and the merge into #3 is answered with `answer`. */
async function pushedBelow(answer: "conflict" | "refused", over: World = {}) {
  const stack = world({ bottom: "open", ...over });
  await stack.settle();
  stack.host.branchUpdates.answers.set(TOP, answer === "conflict" ? { kind: "conflict" } : { kind: "refused", reason: REFUSAL });
  stack.push();
  return stack;
}

/** The stack of {@link stackedHost} with a finished run holding each member, `over` laid on them, and no run recording a stack. `bottom` says whether #1 is open (it is merged unless said). */
function world(over: World = {}) {
  const bottom = over.bottom ?? "merged";
  const host = stackedHost(bottom);
  let queue = { entries: [
    finishedRun({ key: "A11-1", branch: BOTTOM_BRANCH, url: BOTTOM }, { pullStates: { [BOTTOM]: bottom } }),
    finishedRun({ key: "A11-2", branch: NEXT_BRANCH, url: NEXT }, over.next),
    finishedRun({ key: "A11-3", branch: TOP_BRANCH, url: TOP }, over.top),
  ] } as unknown as Queue;
  const context = () => ({
    settings: { planner: null }, codeHost: host, store: { get: () => queue, set: (changed: Queue) => { queue = changed; } }, now: () => 1_000_000, stackMergeAsked: new Map(), restacked: new Map(), restackSaid: new Set<string>(), rebasing: new Set<string>(), mergeFlows: new Map(), baseMerges: new Map(),
  }) as unknown as PoolContext;
  let ctx = context();
  const run = (key = "A11-3"): Entry => queue.entries.find((each) => each.ticket.key === key)!;
  const asked = () => host.branchUpdates.asked.map(({ url, expectedHead }) => `${url} ${expectedHead}`);
  const askedOfTop = () => asked().filter((update) => update.startsWith(TOP));
  const sweep = () => retargetStacked(ctx);
  const push = () => { host.pullAt(NEXT)!.head = PUSHED_HEAD; };
  const settle = async () => {
    for (const url of [NEXT, TOP]) host.branchUpdates.answers.set(url, { kind: "up-to-date" });
    await sweep();
    host.branchUpdates.answers.clear();
    host.branchUpdates.asked.length = 0;
  };
  return { host, run, asked, askedOfTop, sweep, push, settle, restart: () => { ctx = context(); } };
}

/** The fake host holding #1 on `main`, #2 on #1's branch and #3 on #2's branch. #1's head is its branch's name, which is how the fake knows the base on it has landed. An `updated` branch moves to {@link MERGED_HEAD}, as GitHub moves it. `bottom` is the state of #1. */
function stackedHost(bottom: "open" | "merged") {
  const host = createFakeCodeHost();
  host.seedPull(REPOSITORY, 1, { head: BOTTOM_BRANCH, state: bottom });
  host.seedPull(REPOSITORY, 2, { head: NEXT_HEAD, base: BOTTOM_BRANCH, files: ["src/the-next-member.ts"] });
  host.seedPull(REPOSITORY, 3, { head: TOP_HEAD, base: NEXT_BRANCH, files: ["src/the-top-member.ts"] });
  host.seedMergeFlow(REPOSITORY, { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false });
  const ask = host.updateBranch!.bind(host);
  host.updateBranch = async (url, expectedHead) => {
    const answer = await ask(url, expectedHead);
    if (answer.kind === "updated") host.pullAt(url)!.head = MERGED_HEAD;
    return answer;
  };
  return host;
}

/** What the sweep's log wrote while `act` ran, one entry per write to stderr. */
async function logged(act: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  const capture = (chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; };
  process.stderr.write = capture as typeof process.stderr.write;
  await act().finally(() => { process.stderr.write = write; });
  return lines;
}

test("HEY-89: in a three-member stack the top member is given the middle member's branch once the restack has moved it", async () => {
  const { sweep, run, asked, askedOfTop } = world();
  await sweep();
  await sweep();
  assert.deepEqual(asked(), [`${NEXT} ${NEXT_HEAD}`, `${TOP} ${TOP_HEAD}`], "the restack of #2, then one update of #3 at its own head");
  assert.equal(askedOfTop().length, 1);
  assert.equal(run("A11-2").retargets![NEXT], "#2 restacked on main after #1 merged");
  assert.equal(run().retargets, undefined, "a follow that worked says nothing on the card");
  assert.equal(run().stackBase, undefined, "and the board records no stack");
});

test("HEY-89: a push to the branch below is followed while the member below it is still open, and logged", async () => {
  const { settle, sweep, push, askedOfTop } = world({ bottom: "open" });
  await settle();
  push();
  const lines = await logged(sweep);
  assert.deepEqual(askedOfTop(), [`${TOP} ${TOP_HEAD}`]);
  assert.deepEqual(lines.filter((line) => line.includes("#3")), [`ticket:serve: A11-3: #3 brought up to date with #2's branch ${NEXT_BRANCH} at ddddddd\n`]);
});

test("HEY-89: with nothing moved below, a later sweep asks the code host nothing", async () => {
  const { settle, sweep, asked } = world({ bottom: "open" });
  await settle();
  await sweep();
  await sweep();
  assert.deepEqual(asked(), []);
});

test("HEY-89: with nothing moved below, a later sweep makes none of the code host's unshared reads of the member", async () => {
  const { host, settle, sweep } = world({ bottom: "open" });
  await settle();
  host.calls.length = 0;
  await sweep();
  assert.deepEqual(host.calls.filter((call) => call.startsWith("stackMergeFactsOf")), []);
});

test("HEY-89: a member that already has the branch below adds no commit, shows no note and is not asked about again", async () => {
  const { host, sweep, push, settle, run, askedOfTop } = world({ bottom: "open" });
  await settle();
  host.branchUpdates.answers.set(TOP, { kind: "up-to-date" });
  push();
  await sweep();
  await sweep();
  assert.equal(host.pullAt(TOP)!.head, TOP_HEAD);
  assert.equal(run().retargets, undefined);
  assert.equal(askedOfTop().length, 1);
});

test("HEY-89: after a restart each member is asked about once, and an up-to-date answer says nothing", async () => {
  const { host, sweep, settle, restart, run, asked } = world({ bottom: "open" });
  await settle();
  for (const url of [NEXT, TOP]) host.branchUpdates.answers.set(url, { kind: "up-to-date" });
  restart();
  const lines = await logged(async () => { await sweep(); await sweep(); });
  assert.deepEqual(asked(), [`${NEXT} ${NEXT_HEAD}`, `${TOP} ${TOP_HEAD}`]);
  assert.equal(run().retargets, undefined);
  assert.deepEqual(lines.filter((line) => line.includes("brought up to date")), []);
});

test("HEY-89: a conflict starts a conflict round whose feedback names the stack, the branch and the member", async () => {
  const { sweep, run } = await pushedBelow("conflict");
  await sweep();
  assert.equal(run().phase, "queued");
  assert.ok(run().feedback!.includes(`${TOP} conflicts with its base branch ${NEXT_BRANCH}.`), "the sentence a conflict round is recognised by");
  assert.ok(run().feedback!.includes(`A11-3 is stacked on A11-2; the branch of its pull request #2 (${NEXT}) moved to ddddddd, and merging it into ${TOP} conflicted.`));
  assert.deepEqual(run().conflictBase, { [TOP]: PUSHED_HEAD }, "the commit alone, as the watch records it, so its round at the same base counts toward the cap");
});

test("HEY-89: a conflict the board cannot start a round for says so on the card", async () => {
  const { sweep, run } = await pushedBelow("conflict", { top: { waitingOnTicket: "A11-9" } });
  await sweep();
  assert.equal(run().phase, "finished");
  assert.equal(run().retargets?.[TOP], `${CONFLICT_LEAD}, and no conflict round starts on this run`);
});

test("HEY-89: at the round cap the note says Respond to review starts another, and stays while nothing moves", async () => {
  const { sweep, run, askedOfTop } = await pushedBelow("conflict", { top: AT_CAP });
  await sweep();
  await sweep();
  assert.equal(run().phase, "finished");
  assert.equal(run().retargets?.[TOP], CAPPED_NOTE);
  assert.equal(askedOfTop().length, 1, "asked once for this head below");
});

test("HEY-89: a conflict note goes once the member's own head moves, since it was said of the old one", async () => {
  const { host, sweep, run, askedOfTop } = await pushedBelow("conflict", { top: AT_CAP });
  await sweep();
  host.pullAt(TOP)!.head = MERGED_HEAD;
  await sweep();
  await sweep();
  assert.equal(run().retargets, undefined);
  assert.equal(askedOfTop().length, 1);
});

test("HEY-89: a refused update says agent-org tries again, is asked again, and its note goes once it works", async () => {
  const { host, sweep, run, askedOfTop } = await pushedBelow("refused");
  await sweep();
  assert.equal(run().retargets?.[TOP], REFUSED_NOTE);
  await sweep();
  assert.equal(askedOfTop().length, 2);
  host.branchUpdates.answers.clear();
  await sweep();
  assert.equal(run().retargets, undefined);
});

test("HEY-89: a refusal that stands is logged once, not on every sweep", async () => {
  const { sweep } = await pushedBelow("refused");
  const lines = await logged(async () => { await sweep(); await sweep(); });
  assert.equal(lines.filter((line) => line.includes("could not be brought up to date")).length, 1);
});

for (const [whose, unreadable] of [["the member below", NEXT], ["the member itself", TOP]]) {
  test(`HEY-89: a note stands while ${whose} cannot be read`, async () => {
    const { host, sweep, run } = await pushedBelow("refused");
    await sweep();
    const read = host.readPullFeedback.bind(host);
    host.readPullFeedback = async (url, self) => (url === unreadable ? null : read(url, self));
    await sweep();
    assert.equal(run().retargets?.[TOP], REFUSED_NOTE);
  });
}

test("HEY-89: once the member below merges, the follow's note gives way to the restack's", async () => {
  const { host, sweep, run } = await pushedBelow("refused");
  await sweep();
  host.branchUpdates.answers.clear();
  Object.assign(host.pullAt(NEXT)!, { state: "merged", head: NEXT_BRANCH });
  await sweep();
  assert.deepEqual(run().retargets, { [TOP]: "#3 restacked on main after #2 merged" });
});

test("HEY-89: a run with a workspace open keeps its note and is not written to", async () => {
  const { host, sweep, run, asked } = world({ bottom: "open", top: { workspace: "w1", retargets: { [TOP]: REFUSED_NOTE } } });
  await sweep();
  assert.deepEqual(asked(), [`${NEXT} ${NEXT_HEAD}`]);
  assert.equal(run().retargets?.[TOP], REFUSED_NOTE);
  assert.equal(host.pullAt(TOP)!.head, TOP_HEAD);
});

test("HEY-89: a run that is not finished is not written to", async () => {
  const { sweep, askedOfTop } = world({ bottom: "open", top: { phase: "running" } });
  await sweep();
  assert.deepEqual(askedOfTop(), []);
});

test("HEY-89: a member that is queued to merge is not pushed to", async () => {
  const { host, sweep, askedOfTop } = world({ bottom: "open" });
  host.stackMerges.facts.set(TOP, { stacked: true, settled: "queued" });
  await sweep();
  assert.deepEqual(askedOfTop(), []);
});

test("HEY-89: a recorded stack is left to rebaseStacked, and its branch is not updated here", async () => {
  const stackBase = { key: "A11-2", repo: "agent-org", branch: NEXT_BRANCH, sha: "f".repeat(40) };
  const { sweep, askedOfTop } = world({ bottom: "open", top: { stackBase } });
  await sweep();
  assert.deepEqual(askedOfTop(), []);
});

test("HEY-89: the head the run ended at moves with the branch, so the update is not read as a person's push", async () => {
  const { sweep, run } = world({ bottom: "open", top: { outcomeHeads: { [TOP]: TOP_HEAD } } });
  await sweep();
  assert.deepEqual(run().outcomeHeads, { [TOP]: MERGED_HEAD });
});

test("HEY-89: the arm bot is not asked to merge a member on the sweep that moved its branch", async () => {
  const ready = { head: TOP_HEAD, approved: true, review: "approved", red: [], pending: [] };
  const { host, sweep, askedOfTop } = world({ bottom: "open", top: { pullHeads: { [TOP]: ready } } });
  host.stackMerges.facts.set(TOP, { stacked: true });
  await sweep();
  assert.equal(askedOfTop().length, 1);
  assert.deepEqual(host.stackMerges.requests, []);
});

test("HEY-89: a member the code host reads as closed is not updated", async () => {
  const { host, sweep, askedOfTop } = world({ bottom: "open" });
  host.pullAt(TOP)!.state = "closed";
  await sweep();
  assert.deepEqual(askedOfTop(), []);
});

test("HEY-89: a run that took a workspace while the sweep was reading is not pushed to", async () => {
  const { host, sweep, run, askedOfTop } = world({ bottom: "open" });
  const facts = host.stackMergeFactsOf!.bind(host);
  host.stackMergeFactsOf = async (url) => {
    if (url === TOP) Object.assign(run(), { workspace: "w1" });
    return facts(url);
  };
  await sweep();
  assert.deepEqual(askedOfTop(), []);
});

for (const [merge, state] of [["a follow", "open"], ["the restack after a merge", "merged"]] as const) {
  test(`HEY-89: the watch reads ${merge} the host makes after it has answered as the board's own, not as a person's push`, async () => {
    const host = createFakeCodeHost("worker-bot");
    host.seedPull(REPOSITORY, 1, { head: "a11-1-work", state });
    host.seedPull(REPOSITORY, 2, { head: NEXT_HEAD, base: "a11-1-work" });
    const fixture = poolFixture({ keys: ["A11-2"] });
    const ready = (url: string) => ({ kind: "ready-pr" as const, prs: [{ repo: "agent-org", url }] });
    const stack = finishedWith("A11-2", ready(NEXT), 20, finishedWith("A11-1", ready(BOTTOM), 10));
    fixture.store.set(replace(stack, "A11-2", (entry) => ({ ...entry, outcomeHeads: { [NEXT]: NEXT_HEAD } })));
    const pool = fixture.restart({ codeHost: host });
    await pool.retargetStacked();
    assert.deepEqual(host.branchUpdates.asked.map(({ url }) => url), [NEXT]);
    host.pullAt(NEXT)!.head = MERGED_HEAD;
    await pool.watchFeedback();
    await pool.startReadsSettled();
    assert.equal(fixture.entry("A11-2").outcomeHeads?.[NEXT], MERGED_HEAD);
  });
}
