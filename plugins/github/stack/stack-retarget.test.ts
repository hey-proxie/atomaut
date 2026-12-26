// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a fake that answers from a table of pull requests, branches and default branches: no network, and no pull request is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { isComparisonNeeded, baseKindOf, isBranchLookupNeeded, sweepRetargets, sweepRetargetsAsync, type Gh } from "./stack-retarget.ts";
import type { ComparedBaseCase, HeadOnDefaultCheck, HeadPull, PullBaseAndState, RetargetSweepOptions, RetargetWorld } from "./stack-retarget.types.ts";

const STACKED = "https://github.com/a11ign/agent-org/pull/1749";
const OTHER = "https://github.com/a11ign/agent-org/pull/1750";

/**
 * The value that follows `flag` in `arguments_`, as `gh` reads its options.
 * @param arguments_ the `gh` argv
 * @param flag the option whose value is wanted
 */
const valueAfter = (arguments_: string[], flag: string) => arguments_[arguments_.indexOf(flag) + 1];

/**
 * The commit a merged pull request from `branch` merged.
 * @param branch the branch the pull request came from
 */
const mergedOid = (branch: string) => `merged-${branch}`;

/**
 * The commit `branch` is at: the one it is at unless `world` says it moved on.
 * @param world the fake GitHub's world
 * @param branch the branch whose commit is wanted
 */
const headOf = (world: RetargetWorld, branch: string) => world.branchHeads?.[branch] ?? mergedOid(branch);

/**
 * A `gh` that answers from `world` and records each call. A `pr edit` moves the base in `world`, as GitHub does.
 * @param world the fake GitHub's world
 */
function fakeGh(world: RetargetWorld) {
  const calls: string[][] = [];
  const pulls: Record<string, PullBaseAndState> = {
    [STACKED]: { base: world.base, state: world.state ?? "OPEN" },
    [OTHER]: { base: world.base, state: "OPEN" },
  };
  const viewOf = (target: string): string => {
    if (world.unreadable?.includes(target)) throw new Error("gh: could not resolve (HTTP 502)");
    const pull = pulls[target];
    return JSON.stringify({ baseRefName: pull.base, state: pull.state });
  };
  const branchHeadOf = (subcommand: string): string => {
    const branch = decodeURIComponent(subcommand.split("/branches/", 2)[1]);
    if (world.branches?.includes(branch)) return headOf(world, branch);
    throw new Error("gh: Not Found (HTTP 404)");
  };
  const editBase = (arguments_: string[], target: string): string => {
    if (world.editRefused !== undefined) throw new Error(world.editRefused);
    pulls[target].base = valueAfter(arguments_, "--base");
    return "";
  };
  const gh: Gh = (arguments_) => {
    calls.push(arguments_);
    const [command, subcommand, target] = arguments_;
    if (command === "pr" && subcommand === "view") return viewOf(target);
    if (command === "repo" && subcommand === "view") return `${world.defaultBranch ?? "main"}\n`;
    if (command === "pr" && subcommand === "list") return listHeads(world, arguments_);
    if (command === "api" && subcommand.includes("/compare/")) return compareAnswer(world, subcommand);
    if (command === "api") return branchHeadOf(subcommand);
    if (command === "pr" && subcommand === "edit") return editBase(arguments_, target);
    throw new Error(`unexpected gh ${arguments_.join(" ")}`);
  };
  return { gh, calls, pulls };
}

/**
 * The `gh pr list --head <branch>` answer: the states the world gives that branch, each paired with the oid merging it would have produced.
 * @param world the fake GitHub's world
 * @param arguments_ the `gh` argv whose `--head` names the branch
 */
function listHeads(world: RetargetWorld, arguments_: string[]): string {
  const head = valueAfter(arguments_, "--head");
  const states = world.heads?.[head] ?? [];
  return JSON.stringify(states.map((state) => ({ state, headRefOid: mergedOid(head) })));
}

/**
 * The `gh api` compare answer: "behind" when the world puts the compared commit on the default branch, "diverged" otherwise.
 * @param world the fake GitHub's world
 * @param subcommand the `gh api` path, holding the `commit...commit` of the compare
 */
function compareAnswer(world: RetargetWorld, subcommand: string): string {
  const commit = subcommand.split("...", 2)[1];
  return world.onDefault?.includes(commit) ? "behind" : "diverged";
}

/** The bases the run's blockers are on, which the sweep may move: the stacked pull request's base is one of them in every test but the one that says otherwise. */
const STACKED_ON = new Set(["nbf-1-fit"]);

/**
 * Runs one sweep: each call is one instance's sweep, with its own memory of the default branch, on the bases the run was stacked on.
 * @param urls the pull requests the sweep reads
 * @param gh the fake `gh`
 * @param options the notes the last sweep left, by pull request
 * @param options.previous the notes the last sweep left, by pull request
 */
const sweep = (urls: string[], gh: Gh, { previous = {} }: RetargetSweepOptions = {}) => {
  const said: string[] = [];
  const notes = sweepRetargets({ urls, previous, stacked: STACKED_ON, defaults: new Map(), gh, log: (line) => { said.push(line); } });
  return { notes, said };
};

test("A11-106: a base no blocker of the run is on is not moved, even when a pull request from that branch merged", () => {
  const fake = fakeGh({ base: "release/2", heads: { "release/2": ["MERGED"] }, branches: ["release/2"] });
  const { notes, said } = sweep([STACKED], fake.gh);
  assert.deepEqual([notes, said], [{}, []]);
  assert.equal(fake.calls.some((arguments_) => arguments_[1] === "edit"), false, "the worker's own base is not the board's to move");
});

test("A11-106: a stacked pull request whose base merged is moved to the default branch, and its head is never touched", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"] });
  const { notes, said } = sweep([STACKED], fake.gh);
  assert.deepEqual(notes, {}, "retargeted, so nothing is said");
  assert.deepEqual(fake.calls.filter((arguments_) => arguments_[1] === "edit"), [["pr", "edit", STACKED, "--base", "main"]], "one edit, to the default branch");
  assert.equal(fake.pulls[STACKED].base, "main", "read back");
  assert.equal(fake.calls.some((arguments_) => ["push", "rebase", "merge", "ready", "close"].includes(arguments_[1] ?? arguments_[0])), false, "no push, rebase, merge, or close");
  assert.deepEqual(said, [`${STACKED}: its base nbf-1-fit merged, so it now targets main`]);
});

const GONE: RetargetWorld = { base: "nbf-1-fit", heads: { "nbf-1-fit": ["CLOSED"] } };
/**
 * The `gh` calls among `calls` that change a pull request on GitHub: its base, its labels, its branch, its state.
 * @param calls the `gh` argv lists a fake GitHub was asked
 */
const writes = (calls: string[][]) => calls.filter((arguments_) => arguments_[1] === "edit" || arguments_.includes("-X") || ["push", "rebase", "merge", "ready", "close"].includes(arguments_[1] ?? arguments_[0]));
const MOVED = `${STACKED}: its base nbf-1-fit is gone with nothing merged from it, so it now targets main`;

test("A11-501: a stacked base whose branch was deleted with nothing merged is retargeted to the default branch, with no note, and its head is never touched", () => {
  const fake = fakeGh(GONE);
  const { notes, said } = sweep([STACKED], fake.gh);
  assert.deepEqual(writes(fake.calls), [["pr", "edit", STACKED, "--base", "main"]], "one edit, and nothing else is written: no label, push, rebase, merge, ready or close");
  assert.equal(fake.pulls[STACKED].base, "main", "read back");
  assert.deepEqual(notes, {}, "a retarget that worked needs nobody, so nothing is said");
  assert.deepEqual(said, [MOVED]);
});

test("A11-501: a gone base whose retarget GitHub refuses keeps a retry note, and the next sweep retargets it again", () => {
  const fake = fakeGh({ ...GONE, editRefused: "gh: Resource not accessible by integration (HTTP 403)" });
  const first = sweep([STACKED], fake.gh);
  assert.equal(first.notes[STACKED], `Needs retarget: ${STACKED} still targets nbf-1-fit, whose branch is gone; retarget failed, and atomaut tries again: gh: Resource not accessible by integration (HTTP 403)`);
  assert.deepEqual(first.said, [`${STACKED}: could not be retargeted from nbf-1-fit to main: gh: Resource not accessible by integration (HTTP 403)`]);
  const second = sweep([STACKED], fake.gh, { previous: first.notes });
  assert.equal(fake.calls.filter((arguments_) => arguments_[1] === "edit").length, 2, "the edit is made again");
  assert.equal(second.notes[STACKED], first.notes[STACKED]);
});

test("A11-501: a retarget that GitHub made but whose read-back failed is a note, which the next sweep, finding it moved, drops", () => {
  const fake = fakeGh(GONE);
  let readBack = 0;
  const isReadBack = (arguments_: string[]) => valueAfter(arguments_, "--json") === "baseRefName,state" && fake.calls.some((call) => call[1] === "edit");
  const gh: Gh = (arguments_) => {
    if (isReadBack(arguments_) && readBack++ === 0) throw new Error("gh: HTTP 502");
    return fake.gh(arguments_);
  };
  const first = sweep([STACKED], gh);
  assert.match(first.notes[STACKED] ?? "", /retarget failed, and atomaut tries again: gh: HTTP 502$/);
  const second = sweep([STACKED], gh, { previous: first.notes });
  assert.deepEqual(second.notes, {}, "on its new base, its retarget note is gone");
  assert.equal(fake.calls.filter((arguments_) => arguments_[1] === "edit").length, 1);
});

test("A11-501: a gone base is retargeted to the repository's own default branch, whatever it is called", () => {
  const fake = fakeGh({ base: "nbf-1-fit", defaultBranch: "release/2", heads: {} });
  assert.deepEqual(sweep([STACKED], fake.gh).notes, {});
  assert.equal(fake.pulls[STACKED].base, "release/2");
});

test("A11-501: a gone base that is not one the run was stacked on is still left alone", () => {
  const fake = fakeGh({ base: "someone-else", heads: { "someone-else": ["CLOSED"] } });
  assert.deepEqual(Object.values(sweep([STACKED], fake.gh)), [{}, []]);
  assert.deepEqual(writes(fake.calls), []);
});

test("A11-106: a base an open pull request builds on, a long-lived branch no pull request came from, and the default branch are left alone", () => {
  const worlds: RetargetWorld[] = [
    { base: "nbf-1-fit", heads: { "nbf-1-fit": ["OPEN", "MERGED"] }, branches: ["nbf-1-fit"] },
    { base: "release/2", heads: {}, branches: ["release/2"] },
    { base: "main", heads: {} },
  ];
  const assertLeavesBaseAlone = (world: RetargetWorld): void => {
    const fake = fakeGh(world);
    const { notes, said } = sweep([STACKED], fake.gh);
    assert.deepEqual([notes, said], [{}, []], JSON.stringify(world));
    assert.equal(fake.calls.some((arguments_) => arguments_[1] === "edit"), false, JSON.stringify(world));
  };
  for (const world of worlds) assertLeavesBaseAlone(world);
});

test("A11-106: a refused edit keeps its reason on the pull request, and the next sweep asks again", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], editRefused: "gh: Resource not accessible by integration (HTTP 403)" });
  const first = sweep([STACKED], fake.gh);
  assert.equal(first.notes[STACKED], `Needs retarget: ${STACKED} still targets nbf-1-fit, whose pull request merged; retarget failed, and atomaut tries again: gh: Resource not accessible by integration (HTTP 403)`);
  assert.equal(first.said.length, 1);
  const second = sweep([STACKED], fake.gh, { previous: first.notes });
  assert.equal(fake.calls.filter((arguments_) => arguments_[1] === "edit").length, 2, "the edit is made again");
  assert.match(second.notes[STACKED] ?? "", /retarget failed/);
});

test("A11-106: a pull request that cannot be read keeps the note it had, and is asked again, never retargeted on a guess", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], unreadable: [STACKED] });
  const previous = { [STACKED]: "Needs retarget: earlier" };
  const { notes, said } = sweep([STACKED], fake.gh, { previous });
  assert.deepEqual(notes, previous);
  assert.equal(fake.calls.some((arguments_) => arguments_[1] === "edit"), false);
  assert.match(said[0], /its base could not be checked, so the next sweep asks again/);
});

/**
 * A `gh` that answers the reads of an open pull request, and fails every other read with an answer that is not a 404.
 * @param arguments_ the `gh` argv
 */
const unanswerableBranchGh: Gh = (arguments_) => {
  if (arguments_[0] === "pr" && arguments_[1] === "view") return JSON.stringify({ baseRefName: "nbf-1-fit", state: "OPEN" });
  if (arguments_[0] === "repo") return "main\n";
  if (arguments_[0] === "pr" && arguments_[1] === "list") return "[]";
  throw new Error("gh: Bad credentials (HTTP 401)");
};

test("A11-106: a branch that cannot be looked up, rather than found missing, is not said to be gone", () => {
  const { notes } = sweep([STACKED], unanswerableBranchGh);
  assert.deepEqual(notes, {}, "an answer that is not a 404 is no evidence the branch is gone");
});

test("A11-106: the default branch of a repository is read once per sweep, however many of its pull requests are asked", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"] });
  const defaults = new Map<string, string>();
  sweepRetargets({ urls: [STACKED, OTHER], previous: {}, stacked: STACKED_ON, defaults, gh: fake.gh, log: () => {} });
  assert.equal(fake.calls.filter((arguments_) => arguments_[0] === "repo").length, 1);
  assert.deepEqual([...defaults], [["a11ign/agent-org", "main"]]);
});

test("A11-106: a pull request that already merged or closed is not retargeted", () => {
  const fake = fakeGh({ base: "nbf-1-fit", state: "MERGED", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"] });
  assert.deepEqual(sweep([STACKED], fake.gh).notes, {});
  assert.equal(fake.calls.some((arguments_) => arguments_[1] === "edit"), false);
});

/** The heads of one pull request in `state`, at commit c1. */
const headAt = (state: string): HeadPull[] => [{ state, oid: "c1" }];

/**
 * The kind of a base whose pull requests are `heads`, whose branch head is `branchHead`, and which is not on the default branch.
 * @param base the base branch
 * @param heads the pull requests whose head is the base
 * @param branchHead the commit the branch is at now, undefined once deleted
 */
const kindOfBase = (base: string, heads: HeadPull[], branchHead: string | undefined) => baseKindOf({ base, defaultBranch: "main", heads, branchHead, isHeadOnDefault: () => false });

test("A11-106: the base's kind is merged when its pull request merged with none open, gone when its branch is missing, and kept when it exists", () => {
  assert.equal(kindOfBase("main", headAt("MERGED"), "c1"), "current");
  assert.equal(kindOfBase("b", [...headAt("MERGED"), ...headAt("OPEN")], "c1"), "current");
  assert.equal(kindOfBase("b", headAt("MERGED"), undefined), "merged");
  assert.equal(kindOfBase("b", headAt("MERGED"), "c1"), "merged");
  assert.equal(kindOfBase("b", headAt("CLOSED"), undefined), "gone");
  assert.equal(kindOfBase("b", [], "c1"), "kept");
});

test("A11-466: a base whose pull request merged but whose branch has moved on is ahead, unless its head is on the default branch", () => {
  const heads = [{ state: "MERGED", oid: "c1" }];
  const kind = (isHeadOnDefault: HeadOnDefaultCheck) => baseKindOf({ base: "b", defaultBranch: "main", heads, branchHead: "c2", isHeadOnDefault });
  assert.equal(kind(() => false), "ahead");
  assert.equal(kind(() => true), "merged");
});

test("A11-466: a stacked pull request keeps its base when an earlier pull request from the branch merged and the branch has commits since that are not on the default branch", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], branchHeads: { "nbf-1-fit": "step-3" } });
  const { notes, said } = sweep([STACKED], fake.gh);
  assert.deepEqual([notes, said], [{}, []]);
  assert.equal(fake.calls.some((arguments_) => arguments_[1] === "edit"), false, "the base's step 3 is not reviewed or merged, so the pull request stays on it");
  assert.equal(fake.pulls[STACKED].base, "nbf-1-fit");
});

test("A11-466: the comparison names a default branch with a slash as GitHub reads it, its slash kept", () => {
  const fake = fakeGh({ base: "nbf-1-fit", defaultBranch: "release/2", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], branchHeads: { "nbf-1-fit": "step-3" } });
  sweep([STACKED], fake.gh);
  assert.deepEqual(fake.calls.filter((arguments_) => arguments_[1]?.includes("/compare/")).map((arguments_) => arguments_[1]), ["repos/a11ign/agent-org/compare/release/2...step-3"]);
});

test("A11-466: a base whose head is on the default branch is retargeted, as a squash merge leaves it (the head is not the commit the pull request merged)", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], branchHeads: { "nbf-1-fit": "later" }, onDefault: ["later"] });
  const { said } = sweep([STACKED], fake.gh);
  assert.deepEqual(said, [`${STACKED}: its base nbf-1-fit merged, so it now targets main`]);
  assert.equal(fake.pulls[STACKED].base, "main");
});

test("A11-149: two instances sweep one stacked pull request, and one edit moves its base: the second reads the default branch and edits nothing", () => {
  const fake = fakeGh({ base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"] });
  const first = sweep([STACKED], fake.gh);
  const second = sweep([STACKED], fake.gh);
  assert.deepEqual([first.notes, second.notes], [{}, {}], "neither says anything: the first retargeted it and the second found it done");
  assert.deepEqual(fake.calls.filter((arguments_) => arguments_[1] === "edit"), [["pr", "edit", STACKED, "--base", "main"]], "exactly one edit reaches GitHub");
  assert.equal(fake.pulls[STACKED].base, "main", "the base is the default branch after both sweeps");
});

/** The instance's loop runs the sweep through an asynchronous `gh`, so these worlds hold the synchronous and the asynchronous sweep to one answer. */
const WORLDS: Record<string, RetargetWorld> = {
  "a merged base is moved": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"] },
  "a deleted base with nothing merged is moved": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["CLOSED"] } },
  "a deleted base whose edit is refused is a note": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["CLOSED"] }, editRefused: "gh: Resource not accessible by integration (HTTP 403)" },
  "a base an open pull request builds on is left": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["OPEN", "MERGED"] }, branches: ["nbf-1-fit"] },
  "a long-lived branch is left": { base: "release/2", heads: {}, branches: ["release/2"] },
  "a base that moved on after its merged pull request is left": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], branchHeads: { "nbf-1-fit": "step-3" } },
  "a refused edit is a note": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], editRefused: "gh: Resource not accessible by integration (HTTP 403)" },
  "an unreadable pull request keeps its note": { base: "nbf-1-fit", heads: { "nbf-1-fit": ["MERGED"] }, branches: ["nbf-1-fit"], unreadable: [STACKED] },
};

for (const [name, world] of Object.entries(WORLDS)) {
  test(`A11-282: the asynchronous sweep asks what the synchronous one asks and answers what it answers: ${name}`, async () => {
    const previous = { [STACKED]: "Needs retarget: earlier" };
    const synchronous = fakeGh(world);
    const expected = sweep([STACKED, OTHER], synchronous.gh, { previous });
    const asynchronous = fakeGh(world);
    const said: string[] = [];
    const notes = await sweepRetargetsAsync({ urls: [STACKED, OTHER], previous, stacked: STACKED_ON, defaults: new Map(), log: (line) => { said.push(line); } },
      (arguments_) => new Promise((done, fail) => setImmediate(() => { try { done(asynchronous.gh(arguments_)); } catch (error) { fail(error); } })));
    assert.deepEqual(notes, expected.notes);
    assert.deepEqual(said, expected.said);
    assert.deepEqual(asynchronous.calls, synchronous.calls, "the same calls in the same order");
  });
}

test("A11-282: the branch is looked for, and compared with the default branch, exactly when the kind of the base depends on it", () => {
  const cases: ComparedBaseCase[] = ["main", "nbf-1-fit"].flatMap((base) => [[], ["OPEN"], ["MERGED"], ["CLOSED"], ["OPEN", "MERGED"]].flatMap((states) => [false, true].map((moved) => ({ base, states, moved }))));
  for (const comparedCase of cases) assertComparedExactlyWhenDecisive(comparedCase);
});

/**
 * Asserts that a base `base` whose pull requests are in `states`, and whose branch has `moved` on or not, is compared with the default branch exactly when `isComparisonNeeded` says it matters.
 * @param args the base, its pull requests' states and whether its branch moved on
 * @param args.base the base branch
 * @param args.states the states of its pull requests
 * @param args.moved whether its branch has moved on
 */
function assertComparedExactlyWhenDecisive({ base, states, moved }: ComparedBaseCase): void {
  const heads = states.map((state) => ({ state, oid: "c1" }));
  const calls: string[] = [];
  const branchHead = isBranchLookupNeeded({ base, defaultBranch: "main", heads }) ? (moved ? "c2" : "c1") : undefined;
  baseKindOf({ base, defaultBranch: "main", heads, branchHead, isHeadOnDefault: () => { calls.push("compared"); return false; } });
  const label = `${base} ${states.join("+")} moved=${moved}`;
  assert.equal(isComparisonNeeded({ heads, branchHead }), calls.length > 0, label);
}

test("HEY-448: a pull request the sweep cannot read is told to onUnread and not logged, and keeps its note", () => {
  const fake = fakeGh({ base: "nbf-1-fit", unreadable: [STACKED] });
  const unread: string[] = [];
  const said: string[] = [];
  const notes = sweepRetargets({ urls: [STACKED], previous: { [STACKED]: "a note" }, stacked: STACKED_ON, defaults: new Map(), gh: fake.gh, log: (line) => { said.push(line); }, onUnread: (url, why) => { unread.push(`${url} ${why}`); } });
  assert.deepEqual([notes, said, unread], [{ [STACKED]: "a note" }, [], [`${STACKED} gh: could not resolve (HTTP 502)`]]);
});
