// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the sweep over the fake code host: a hand-made stack is seeded in memory, and the branch is brought up to date only through the fake's `updateBranch`
/** HEY-44: the restack of a stack the board holds no record of, read from where its pull requests merge into. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost, fakePullUrl } from "../plugins/fakes/code-host.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "./pool-context.ts";
import { retargetStacked } from "./pool-tracker.ts";

const REPOSITORY = "a11ign/agent-org";
const BOTTOM = fakePullUrl(REPOSITORY, 1);
const NEXT = fakePullUrl(REPOSITORY, 2);
const TOP = fakePullUrl(REPOSITORY, 3);
const BOTTOM_BRANCH = "a11-1-the-bottom-member";
const NEXT_BRANCH = "a11-2-the-next-member";
const NEXT_HEAD = "b".repeat(40);
const RESTACKED = "#2 restacked on main after #1 merged";
const CAPPED = "#2 conflicts with main after #1 merged, and the conflict rounds are used up: Respond to review starts another";

/** A finished run of `key` on `branch` holding `url`, with no record of any stack, and `over` laid on it. */
const finishedRun = ({ key, branch, url }: Readonly<{ key: string; branch: string; url: string }>, over: Record<string, unknown> = {}): Entry => ({
  ticket: { key, branch }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: "open" }, ...over,
}) as unknown as Entry;

/** The run of the bottom member, whose pull request merged. */
const bottomRun = (): Entry => finishedRun({ key: "A11-1", branch: BOTTOM_BRANCH, url: BOTTOM }, { pullStates: { [BOTTOM]: "merged" } });

/** A run at the round cap whose last conflict round was started against the merged bottom member. */
const AT_CAP = { rounds: 3, conflictBase: { [NEXT]: `merged ${BOTTOM}` } };

type World = Readonly<{
  next?: Record<string, unknown>; nextBase?: string; flowUnread?: true; bottom?: "open" | "merged"; runLog?: Queue["runLog"]; entries?: (bottom: Entry, next: Entry) => Entry[];
}>;

/** The world `over` describes: #1 (merged into `main` unless `over.bottom` says it is open), and #2, made by hand on #1's branch, or on `over.nextBase`, with a queue of their two runs, neither of which records a stack. */
function world(over: World = {}) {
  const host = createFakeCodeHost();
  host.seedPull(REPOSITORY, 1, { head: BOTTOM_BRANCH, state: over.bottom ?? "merged" });
  host.seedPull(REPOSITORY, 2, { head: NEXT_BRANCH, base: over.nextBase ?? BOTTOM_BRANCH, files: ["src/the-next-member.ts"] });
  host.pullAt(NEXT)!.head = NEXT_HEAD;
  if (over.flowUnread === undefined) host.seedMergeFlow(REPOSITORY, { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false });
  const bottom = bottomRun();
  const next = finishedRun({ key: "A11-2", branch: NEXT_BRANCH, url: NEXT }, over.next);
  let queue = { entries: over.entries?.(bottom, next) ?? [bottom, next], runLog: over.runLog } as unknown as Queue;
  const context = () => ({
    settings: { planner: null }, codeHost: host, store: { get: () => queue, set: (changed: Queue) => { queue = changed; } }, now: () => 1_000_000, stackMergeAsked: new Map(), restacked: new Map(), restackSaid: new Set<string>(), rebasing: new Set<string>(), mergeFlows: new Map(), baseMerges: new Map(),
  }) as unknown as PoolContext;
  let ctx = context();
  const run = (key = "A11-2"): Entry => queue.entries.find((each) => each.ticket.key === key)!;
  const updates = () => host.branchUpdates.asked.map(({ url, expectedHead }) => `${url} ${expectedHead}`);
  const mergeBottom = () => { host.pullAt(BOTTOM)!.state = "merged"; };
  return { host, run, updates, mergeBottom, sweep: () => retargetStacked(ctx), restart: () => { ctx = context(); } };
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

/** A run log in which the board merged the bottom branch into #2 before anything moved its base. */
const BASE_MERGED_FROM_BOTTOM = { "A11-2": [{ at: 1, kind: "base-merge", url: NEXT, base: BOTTOM_BRANCH, step: "behind" }, { at: 2, kind: "base-merge", url: NEXT, base: "main", step: "behind" }] } as unknown as Queue["runLog"];

test("HEY-44: a pull request based by hand on a merged member's branch is restacked on main once, and the card says so", async () => {
  const { host, sweep, run, updates } = world();
  await sweep();
  assert.equal(host.pullAt(NEXT)!.base, "main", "A11-106's retarget moved its base");
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`], "one merge through the code host, at the head that was read");
  assert.deepEqual(run().retargets, { [NEXT]: RESTACKED });
  assert.equal(run().stackBase, undefined, "and the board records no stack");
});

test("HEY-44: with the base already moved to main, the run log's base-merge names the member below", async () => {
  const { sweep, run, updates } = world({ nextBase: "main", runLog: BASE_MERGED_FROM_BOTTOM });
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`]);
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a base the code host moved to main itself after a sweep had read it is still restacked, with nothing in the run log", async () => {
  const { host, sweep, run, updates, mergeBottom } = world({ bottom: "open" });
  host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`], "nothing merged yet: the one ask is the follow's first look at the branch below (HEY-89)");
  assert.equal(run().retargets, undefined);
  host.branchUpdates.asked.length = 0;
  host.branchUpdates.answers.clear();
  mergeBottom();
  host.pullAt(NEXT)!.base = "main";
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`]);
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a second sweep with nothing new merged asks the code host for no update", async () => {
  const { sweep, run, updates } = world();
  await sweep();
  await sweep();
  assert.equal(updates().length, 1);
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a branch already holding main adds no commit and is noted restacked", async () => {
  const { host, sweep, run } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  await sweep();
  assert.equal(host.pullAt(NEXT)!.head, NEXT_HEAD);
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a conflict starts a conflict round whose feedback names the stack and the merged member", async () => {
  const { host, sweep, run } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "conflict" });
  await sweep();
  assert.equal(run().phase, "queued");
  assert.match(run().feedback!, new RegExp(`A11-2 is stacked on A11-1; its pull request #1 \\(${BOTTOM}\\) merged into \`main\``));
});

test("HEY-44: at the round cap the note says Respond to review starts another, and stays on later sweeps and after a restart", async () => {
  const { host, sweep, run, restart } = world({ next: AT_CAP });
  host.branchUpdates.answers.set(NEXT, { kind: "conflict" });
  await sweep();
  assert.equal(run().retargets![NEXT], CAPPED);
  await sweep();
  assert.equal(run().retargets?.[NEXT], CAPPED, "the base is main now, and the sweep still knows the stack");
  restart();
  await sweep();
  assert.equal(run().retargets?.[NEXT], CAPPED, "the note names the member below once the process has forgotten");
});

test("HEY-44: a refused restack is tried again after a restart, from the member its note names", async () => {
  const { host, sweep, run, restart, updates } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "refused", reason: "expected head sha didn't match" });
  await sweep();
  host.branchUpdates.answers.delete(NEXT);
  restart();
  await sweep();
  assert.equal(updates().length, 2);
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a hand-made stack on the branch of a blocker the board never recorded a stack for is restacked", async () => {
  const blockers = [{ key: "A11-1", state: "started", status: "In Review", branch: BOTTOM_BRANCH, pulls: {} }];
  const { sweep, run } = world({ next: { blockers } });
  await sweep();
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a run with a recorded stackBase is restacked from its record and not from its base", async () => {
  const stackBase = { key: "A11-1", repo: "agent-org", branch: BOTTOM_BRANCH, sha: "d".repeat(40) };
  const { sweep, run, updates } = world({ nextBase: "main", next: { stackBase } });
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`], "nothing but the record names the member below");
  assert.equal(run().retargets![NEXT], RESTACKED);
});

test("HEY-44: a base that is no run's branch is said once in the log and nothing is updated", async () => {
  const { sweep, run, updates } = world({ entries: (_bottom, next) => [next] });
  const lines = await logged(async () => { await sweep(); await sweep(); });
  assert.deepEqual(lines.filter((line) => line.includes("merges into")), [
    `ticket:serve: A11-2: #2 merges into ${BOTTOM_BRANCH}, which is the branch of no pull request on the board, so #2 is left as it is when that branch's pull request merges\n`,
  ]);
  assert.deepEqual(updates(), []);
  assert.equal(run().retargets, undefined);
});

test("HEY-44: a pull request on the default branch is in no stack: nothing is said or updated, and no pull request is read by itself for it", async () => {
  const { host, sweep, updates } = world({ nextBase: "main" });
  const lines = await logged(async () => { await sweep(); await sweep(); await sweep(); });
  assert.deepEqual(lines.filter((line) => line.includes("A11-2")), []);
  assert.deepEqual(updates(), []);
  assert.equal(host.calls.filter((call) => call.startsWith("stackMergeFactsOf")).length, 0);
  assert.equal(host.calls.filter((call) => call.startsWith("readMergeFlow")).length, 0, "and `main` needs no read of the merge flow");
});

test("HEY-44: a repository's default branch that is not main is no stack, and neither is one the board cannot ask about", async () => {
  const known = world({ nextBase: "develop" });
  known.host.seedMergeFlow(REPOSITORY, { autoMerge: true, armWorkflow: true, defaultBranch: "develop", private: false, mergeBot: false });
  const unknown = world({ nextBase: "develop", flowUnread: true });
  const lines = await logged(async () => { await known.sweep(); await unknown.sweep(); });
  assert.deepEqual(lines.filter((line) => line.includes("merges into")), []);
});

test("HEY-44: a second pull request of the run that merges into main is not restacked with the hand-made member", async () => {
  const sibling = fakePullUrl(REPOSITORY, 4);
  const prs = [NEXT, sibling].map((url) => ({ repo: "agent-org", url }));
  const { host, sweep, updates } = world({ next: { outcome: { kind: "reviewed", prs }, pullStates: { [NEXT]: "open", [sibling]: "open" } } });
  host.seedPull(REPOSITORY, 4, { head: "a11-4-a-sibling" });
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`]);
});

test("HEY-44: a restacked member that holds nothing of its own is not closed while a pull request made by hand merges into its branch", async () => {
  const top = finishedRun({ key: "A11-3", branch: "a11-3-the-top-member", url: TOP });
  const stacked = world({ entries: (bottom, next) => [bottom, next, top] });
  stacked.host.seedPull(REPOSITORY, 3, { head: "a11-3-the-top-member", base: NEXT_BRANCH });
  stacked.host.pullAt(NEXT)!.files = [];
  stacked.host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  for (let sweeps = 0; sweeps < 4; sweeps += 1) await stacked.sweep();
  assert.equal(stacked.host.pullAt(NEXT)!.state, "open");
  stacked.host.pullAt(TOP)!.base = "main";
  await stacked.sweep();
  await stacked.sweep();
  assert.equal(stacked.host.pullAt(NEXT)!.state, "closed", "with nothing on its branch any more it is closed, as before");
});

test("HEY-44: a run a person stopped is not pushed to for a stack nobody recorded", async () => {
  const { sweep, updates } = world({ next: { outcome: { kind: "stopped", prs: [{ repo: "agent-org", url: NEXT }] }, review: [{ repo: "agent-org", url: NEXT }] } });
  await sweep();
  assert.deepEqual(updates(), []);
});

test("HEY-44: a base moved to main off a branch no run is on is said in the past tense, and not at all once the card says it was restacked", async () => {
  const moved = world({ nextBase: "main", runLog: BASE_MERGED_FROM_BOTTOM, entries: (_bottom, next) => [next] });
  const restacked = world({ nextBase: "main", runLog: BASE_MERGED_FROM_BOTTOM, entries: (_bottom, next) => [next], next: { retargets: { [NEXT]: RESTACKED } } });
  const lines = await logged(async () => { await moved.sweep(); await restacked.sweep(); });
  assert.deepEqual(lines.filter((line) => line.includes("A11-2")), [
    `ticket:serve: A11-2: #2 merged into ${BOTTOM_BRANCH} before it was moved to the default branch, and ${BOTTOM_BRANCH} is the branch of no pull request on the board, so #2 is left as it is\n`,
  ]);
});

test("HEY-44: a hand-made stack in a second repository of a run that records a stack in its first is restacked too", async () => {
  const pluginRepository = "a11ign/plugin";
  const [below, above] = [5, 6].map((number) => fakePullUrl(pluginRepository, number));
  const stackBase = { key: "A11-1", repo: "agent-org", branch: BOTTOM_BRANCH, sha: "d".repeat(40) };
  const prs = [{ repo: "agent-org", url: NEXT }, { repo: "plugin", url: above }];
  const next = { stackBase, outcome: { kind: "reviewed", prs }, pullStates: { [NEXT]: "open", [above]: "open" } };
  const lower = finishedRun({ key: "A11-5", branch: "a11-5-in-plugin", url: below }, { outcome: { kind: "reviewed", prs: [{ repo: "plugin", url: below }] }, pullStates: { [below]: "merged" } });
  const { host, sweep, updates } = world({ next, entries: (bottom, run) => [bottom, run, lower] });
  host.seedPull(pluginRepository, 5, { head: "a11-5-in-plugin", state: "merged" });
  host.seedPull(pluginRepository, 6, { head: "a11-2-in-plugin", base: "a11-5-in-plugin" });
  await sweep();
  assert.deepEqual(updates().map((update) => update.split(" ")[0]), [NEXT, above]);
});

test("HEY-44: an empty member is not closed while the run's own other pull request merges into its branch", async () => {
  const own = fakePullUrl(REPOSITORY, 4);
  const prs = [NEXT, own].map((url) => ({ repo: "agent-org", url }));
  const { host, sweep } = world({ next: { outcome: { kind: "reviewed", prs }, pullStates: { [NEXT]: "open", [own]: "open" } } });
  host.seedPull(REPOSITORY, 4, { head: "a11-4-on-top", base: NEXT_BRANCH });
  host.pullAt(NEXT)!.files = [];
  host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  for (let sweeps = 0; sweeps < 4; sweeps += 1) await sweep();
  assert.equal(host.pullAt(NEXT)!.state, "open");
});

test("HEY-89: a run that took a workspace while the restack was reading is not pushed to", async () => {
  const { host, sweep, run, updates } = world();
  const facts = host.stackMergeFactsOf!.bind(host);
  host.stackMergeFactsOf = async (url) => {
    Object.assign(run(), { workspace: "w1" });
    return facts(url);
  };
  await sweep();
  assert.deepEqual(updates(), []);
});
