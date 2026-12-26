// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions, and a fake storage
import { test } from "node:test";
import type { ViewEntry } from "./view-types-and-filters.ts";
import type { BehindOptions } from "./blocker-holds-and-stacking.types.ts";
import { overrideNote, START_ANYWAY_TITLE, rebaseNote, repositoryLabel, repositoryOf, runActions, runStatus, waitsOn, waitNote, releasedNote, repositoryOfPull, stackedOn, stackNote } from "./pull-status-and-notes.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { run } from "./view-entries-fixture.ts";
import assert from "node:assert/strict";

test("HEY-184: a blocker with an open pull request in the run's planned repository is waited for, not stacked on, until the run is recorded as stacked on it; any other blocker holds the run as well", () => {
  const draft = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const elsewhere = "https://github.com/acme/nbl-ui-platform-libs/pull/7";
  const stackable = { key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" } };
  const otherRepository = { key: "NBF-2", state: "started", status: "In Review", branch: "nbf-2", pulls: { [elsewhere]: "open" } };
  const merged = { key: "NBF-3", state: "started", status: "In Review", branch: "nbf-3", pulls: { "https://github.com/acme/nbl-ui-netbox/pull/13": "merged" } };
  const notStarted = { key: "NBF-4", state: "unstarted", status: "Todo", branch: "nbf-4", pulls: {} };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable, otherRepository, merged, notStarted], blockersDeclared: { "https://github.com/acme/nbl-ui-netbox/pull/13": { kind: "none" } } });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "the board starts no new stack (HEY-184)");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1", "NBF-2", "NBF-4"], "NBF-1's open pull request holds the run for its merge; another repository's or no pull request holds it too; NBF-3's merged, so it holds nothing (A11-154)");
  const onlyStackable = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable] });
  assert.equal(runStatus(onlyStackable, [onlyStackable]), "blocked", "a run not recorded as stacked waits for the open pull request to merge");
  assert.deepEqual(waitsOn(onlyStackable, [onlyStackable]).map((b) => b.key), ["NBF-1"]);
  const alreadyStacked = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [stackable], stackBase: { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: "a".repeat(40) } });
  assert.deepEqual(stackedOn(alreadyStacked, [alreadyStacked]), [{ key: "NBF-1", url: draft, repo: "nbl-ui-netbox", branch: "nbf-1-fit", head: null }], "a run recorded as stacked on it keeps its stack");
  assert.equal(runStatus(alreadyStacked, [alreadyStacked]), "queued", "and nothing holds it");
  const unplanned = run({ ticket: { key: "NBF-9" }, phase: "queued", blockers: [stackable] });
  assert.deepEqual([stackedOn(unplanned, [unplanned]), runStatus(unplanned, [unplanned])], [[], "blocked"], "a run with no planned repository never stacks");
  const unplannedStacked = run({ ticket: { key: "NBF-9" }, phase: "queued", blockers: [stackable], stackBase: { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: "a".repeat(40) } });
  assert.deepEqual(stackedOn(unplannedStacked, [unplannedStacked]), [], "nor does one recorded as stacked, once it has no repository to stack in");
  for (const state of ["canceled", "duplicate"]) {
    const gone = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, state }] });
    assert.deepEqual([stackedOn(gone, [gone]), runStatus(gone, [gone])], [[], "queued"], `a ${state} blocker is not stacked on and holds nothing: the run starts on the default branch (A11-497)`);
  }
  const noBranch = withoutKeys(stackable, "branch");
  const unbranched = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [noBranch] });
  assert.deepEqual([stackedOn(unbranched, [unbranched]), runStatus(unbranched, [unbranched])], [[], "blocked"], "a blocker whose branch is unknown cannot be built on");
  const finished = run({ ticket: { key: "NBF-9" }, phase: "finished", plannedRepo: "nbl-ui-netbox", blockers: [stackable] });
  assert.deepEqual(stackedOn(finished, [finished]), [], "a finished run is stacked on nothing any more");
  const done = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, state: "completed" }] });
  assert.deepEqual(stackedOn(done, [done]), [], "a blocker that is done is not stacked on: there is nothing to wait for");
  assert.equal(stackNote(stackedOn(alreadyStacked, [alreadyStacked])), "Stacked on NBF-1 #12");
  assert.equal(stackNote([{ key: "NBF-1", url: `${draft}/`, repo: "nbl-ui-netbox", branch: "b", head: null }]), "Stacked on NBF-1 #12", "a URL with a trailing slash keeps its number");
});

test("A11-77: a blocker the planner said to wait on to merge is never stacked on, holds the run until its pull requests merge, then lets it go", () => {
  const draft = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const other = "https://github.com/acme/nbl-ui-netbox/pull/13";
  const stackable = { key: "NBF-1", state: "started", status: "In Review", branch: "nbf-1-fit", pulls: { [draft]: "open" } };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", waitMerged: ["NBF-1"], blockers: [stackable] });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "its open pull request is not stacked on");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1"]);
  assert.equal(runStatus(waiting, [waiting]), "blocked");
  assert.equal(waitNote(waiting, [waiting]), "Waits for NBF-1 to merge");
  const landed = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "merged" } }], blockersDeclared: { [draft]: { kind: "none" } } } as ViewEntry;
  assert.deepEqual(waitsOn(landed, [landed]), [], "its only pull request merged, though the tracker still has NBF-1 in review");
  assert.equal(runStatus(landed, [landed]), "queued", "the run starts once it has merged");
  assert.deepEqual(stackedOn(landed, [landed]), [], "and starts on the default branch: nothing to stack on, so the brief has no stack section");
  assert.equal(waitNote(landed, [landed]), null);
  const oneOpen = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "merged", [other]: "open" } }] };
  assert.deepEqual(waitsOn(oneOpen, [oneOpen]).map((b) => b.key), ["NBF-1"], "one pull request merged and one still open holds the run");
  const closed = { ...waiting, blockers: [{ ...stackable, pulls: { [draft]: "closed" } }] };
  assert.deepEqual(waitsOn(closed, [closed]).map((b) => b.key), ["NBF-1"], "a pull request closed unmerged never lets it go");
  for (const state of ["canceled", "duplicate"]) {
    const gone = { ...waiting, blockers: [{ ...stackable, state, pulls: { [draft]: "open" } }] };
    assert.equal(runStatus(gone, [gone]), "queued", `a ${state} blocker lets go though the planner said to wait for it to merge, even with its pull request still open: it will never finish (A11-497)`);
  }
  const completed = { ...waiting, blockers: [{ ...stackable, state: "completed" }] };
  assert.equal(runStatus(completed, [completed]), "queued", "a blocker the tracker completed still lets go");
  const unmarked = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", blockers: [{ ...stackable, pulls: { [draft]: "merged" } }], blockersDeclared: { [draft]: { kind: "none" } } });
  assert.deepEqual(waitsOn(unmarked, [unmarked]), [], "marked or not, a merged pull request lets the run go, whatever state its ticket is in (A11-154)");
  const mixed = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "nbl-ui-netbox", waitMerged: ["NBF-1"],
    blockers: [stackable, { key: "NBF-2", state: "started", status: "In Review", branch: "nbf-2", pulls: { [other]: "open" } }, { ...stackable, key: "NBF-3", branch: "nbf-3", pulls: {} }] });
  assert.deepEqual(stackedOn(mixed, [mixed]), [], "a blocker the planner did not mark is not stacked on either: the board starts no new stack (HEY-184)");
  assert.deepEqual(waitsOn(mixed, [mixed]).map((b) => b.key), ["NBF-1", "NBF-2", "NBF-3"], "it waits with the rest");
  const keptStack = { ...mixed, stackBase: { key: "NBF-2", repo: "nbl-ui-netbox", branch: "nbf-2", sha: "a".repeat(40) } } as ViewEntry;
  assert.deepEqual(stackedOn(keptStack, [keptStack]).map((b) => b.key), ["NBF-2"], "a run recorded as stacked on the unmarked blocker keeps its stack");
  assert.deepEqual(waitsOn(keptStack, [keptStack]).map((b) => b.key), ["NBF-1", "NBF-3"], "and one with no open pull request still waits");
  assert.equal(waitNote(keptStack, [keptStack]), "Waits for NBF-1 to merge", "the note names only the blocker the planner marked");
});

test("A11-116: a run is planned for its planner's repository, else its project's, and a planner's null falls back to the project's", () => {
  assert.equal(repositoryOf({ plannedRepo: "control", projectRepo: "agent-org" }), "control", "the planner names another: it wins");
  assert.equal(repositoryOf({ plannedRepo: null, projectRepo: "agent-org" }), "agent-org", "the planner names none: the project's is the default");
  assert.equal(repositoryOf({ projectRepo: "agent-org" }), "agent-org", "a ticket planned alone has the project's");
  assert.equal(repositoryOf({ projectRepo: null }), null, "a project with no repository leaves the worker to choose");
  assert.equal(repositoryOf({}), null);
});

test("A11-116: a run's row names the repository it works in, from its worktrees, its planner, or its project, and the worker chooses only when none names one", () => {
  assert.equal(repositoryLabel({ ticket: { key: "A" }, phase: "running", repos: ["agent-org"], projectRepo: "control" }), "agent-org", "the worktrees it made say most");
  assert.equal(repositoryLabel({ ticket: { key: "A" }, phase: "queued", plannedRepo: "control", projectRepo: "agent-org" }), "control (planned)");
  assert.equal(repositoryLabel({ ticket: { key: "A" }, phase: "queued", plannedRepo: null, projectRepo: "agent-org" }), "agent-org (from its project)", "a planner's null is the project's");
  assert.equal(repositoryLabel({ ticket: { key: "A" }, phase: "queued", projectRepo: null }), "the worker chooses the repo", "a project with no repository");
  assert.equal(repositoryLabel({ ticket: { key: "A" }, phase: "finished" }), "choosing a repo");
});

test("A11-125: a queued run whose plan could not be downloaded is Blocked, says why, and offers only Remove", () => {
  const stuck = run({ ticket: { key: "NBF-9" }, phase: "queued", pathsFailure: "the attachment link is gone" });
  assert.equal(runStatus(stuck, [stuck]), "blocked");
  assert.equal(waitNote(stuck, [stuck]), "Waits: its plan could not be downloaded (the attachment link is gone); the board asks again on every pass");
  assert.deepEqual(runActions(stuck), ["remove"]);
  const free = run({ ticket: { key: "NBF-8" }, phase: "queued" });
  assert.equal(runStatus(free, [free]), "queued", "a run whose plan is not yet asked for is not blocked by it");
  assert.equal(waitNote(free, [free]), null);
});

test("A11-125: a queued run Blocked on an overlap is offered Start anyway beside Remove, and says what it overlapped once started anyway", () => {
  const holder = run({ ticket: { key: "NBF-1" }, phase: "running", paths: ["nbl-ui-netbox:src/pool.ts"] });
  const waiting = run({ ticket: { key: "NBF-2" }, phase: "queued", paths: ["nbl-ui-netbox:src/"] });
  assert.equal(runStatus(waiting, [holder, waiting]), "blocked");
  assert.deepEqual(runActions(waiting, undefined, [holder, waiting]), ["start-anyway", "remove"]);
  assert.match(START_ANYWAY_TITLE, /^Start this run now, beside the run that holds a path it shares/);
  const onBlocker = run({ ticket: { key: "NBF-3" }, phase: "queued", paths: ["nbl-ui-netbox:src/"], blockers: [{ key: "NBF-1", state: "started", status: "In Progress", pulls: {} }] });
  assert.deepEqual(runActions(onBlocker, undefined, [holder, onBlocker]), ["remove"], "a run blocked by a ticket is not offered it");
  const unplanned = run({ ticket: { key: "NBF-4" }, phase: "queued", pathsFailure: "the link is gone" });
  assert.deepEqual(runActions(unplanned, undefined, [unplanned]), ["remove"], "nor a run whose plan could not be read");
  assert.equal(overrideNote(waiting), null, "a run not started anyway says nothing");
  const started = run({ ticket: { key: "NBF-2" }, phase: "running", overlapOverride: { holder: "NBF-1", pull: "12", path: "src/pool.ts", at: 5 } });
  assert.equal(overrideNote(started), "Started anyway: it overlapped NBF-1 #12 on src/pool.ts; a person overrode the wait");
  const unread = run({ ticket: { key: "NBF-5" }, phase: "running", overlapOverride: { holder: "NBF-1", pull: null, path: null, at: 5 } });
  assert.equal(overrideNote(unread), "Started anyway: it overlapped NBF-1 before its changed files were read; a person overrode the wait");
});

test("HEY-184: a blocker whose branch is pushed with no pull request is waited for, not stacked on; a run recorded as stacked on it keeps its stack", () => {
  const head = "a".repeat(40);
  const pushed = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", head, pulls: {} };
  const waiting = run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [pushed] });
  assert.deepEqual(stackedOn(waiting, [waiting]), [], "the board starts no new stack, though the branch is pushed");
  assert.deepEqual(waitsOn(waiting, [waiting]).map((b) => b.key), ["NBF-1"], "the run waits for the blocker");
  assert.equal(runStatus(waiting, [waiting]), "blocked");
  const stacked = run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [pushed], stackBase: { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: head } });
  assert.deepEqual(stackedOn(stacked, [stacked]), [{ key: "NBF-1", url: null, repo: "agent-org", branch: "nbf-1-fit", head }], "a run recorded as stacked on it keeps its stack");
  assert.deepEqual(waitsOn(stacked, [stacked]), [], "its branch is pushed: nothing holds it");
  assert.equal(runStatus(stacked, [stacked]), "queued");
  assert.equal(stackNote(stackedOn(stacked, [stacked])), "Stacked on NBF-1 (branch `nbf-1-fit`, no pull request yet)");
  const planned = run({ ticket: { key: "NBF-9" }, phase: "queued", plannedRepo: "agent-org", projectRepo: null, blockers: [pushed], stackBase: { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: head } });
  assert.equal(runStatus(planned, [planned]), "queued", "a planned repository is enough, with no project default");
});

const waitingFor = (blocker: object, fields: Partial<ViewEntry> = {}) => run({ ticket: { key: "NBF-9" }, phase: "queued", projectRepo: "agent-org", blockers: [blocker as never], ...fields });

test("A11-116: a blocker not pushed, or in a run with no repository, holds the run, and the board says why; a canceled one holds nothing, and the card says so (A11-497)", () => {
  const stackable = { key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", pulls: {} };
  const notPushed = waitingFor(stackable);
  assert.equal(runStatus(notPushed, [notPushed]), "blocked");
  assert.equal(waitNote(notPushed, [notPushed]), "Waits for NBF-1 to push its branch");
  const canceled = waitingFor({ ...stackable, state: "canceled", head: "b".repeat(40) });
  assert.equal(runStatus(canceled, [canceled]), "queued", "a canceled blocker holds nothing, and is not stacked on though its branch is pushed");
  assert.deepEqual([waitNote(canceled, [canceled]), stackedOn(canceled, [canceled])], [null, []], "it is no wait, and the run starts on the default branch");
  assert.equal(releasedNote(canceled), "Not waiting on NBF-1: it was canceled, so it will never finish");
  const duplicate = waitingFor({ ...stackable, state: "duplicate", head: "b".repeat(40) });
  assert.equal(waitNote(duplicate, [duplicate]), null);
  assert.equal(releasedNote(duplicate), "Not waiting on NBF-1: it was marked a duplicate, so it will never finish");
  assert.equal(releasedNote(notPushed), null, "a blocker that may still finish is no release");
  assert.equal(releasedNote({ ...canceled, phase: "running" }), null, "a run that started says nothing of the blockers it no longer waits for");
  const both = waitingFor({ ...stackable, state: "canceled" }, { blockers: [{ ...stackable, state: "canceled" }, { ...stackable, key: "NBF-2", branch: "nbf-2" }] as never });
  assert.deepEqual([waitNote(both, [both]), releasedNote(both)], ["Waits for NBF-2 to push its branch", "Not waiting on NBF-1: it was canceled, so it will never finish"], "a canceled blocker beside a live one: the card says both");
  const noRepository = waitingFor({ ...stackable, head: "b".repeat(40) }, { projectRepo: null });
  assert.equal(waitNote(noRepository, [noRepository]), "Waits for NBF-1: no repository is planned for this ticket, so it cannot stack");
  const merged = waitingFor({ ...stackable, pulls: { "https://github.com/acme/agent-org/pull/3": "merged" } }, { blockersDeclared: { "https://github.com/acme/agent-org/pull/3": { kind: "none" } } });
  assert.equal(waitNote(merged, [merged]), null, "its pull requests merged: nothing holds the run, though the tracker has NBF-1 In Progress (A11-154)");
  const marked = waitingFor({ ...stackable, head: "b".repeat(40) }, { waitMerged: ["NBF-1"] });
  assert.deepEqual(stackedOn(marked, [marked]), [], "a blocker the planner said to wait on to merge is never stacked on, pushed or not");
  assert.equal(waitNote(marked, [marked]), "Waits for NBF-1 to merge");
});

test("A11-150: the board says when a stacked run's blocker branch was merged in, will be, or conflicts with it", () => {
  const base = { key: "NBF-1", repo: "agent-org", branch: "nbf-1-fit", sha: "1111111aaaaaaaa" };
  assert.equal(rebaseNote(run({ phase: "finished" })), null, "a run stacked on nothing says nothing");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: base })), null, "a base that has not moved says nothing");
  assert.equal(rebaseNote(run({ phase: "running", stackBase: { ...base, seen: "2222222bbbbbbbb" } })), "Will have NBF-1 merged in when the worker stops");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, seen: "2222222bbbbbbbb" } })), null, "a finished run is merged by the sweep, not noted");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, sha: "2222222bbbbbbbb", merged: { from: base.sha, to: "2222222bbbbbbbb", at: 1 } } })),
    "Merged NBF-1 into the branch by atomaut (1111111 → 2222222)");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, sha: "2222222bbbbbbbb", rebased: { from: base.sha, to: "2222222bbbbbbbb", at: 1 } } })),
    "Merged NBF-1 into the branch by atomaut (1111111 → 2222222)", "a record a rebase wrote reads as a merge");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"] } } })),
    "Resolving a conflict with NBF-1 in pool.ts", "the conflict is named by its file, and the worker resolves it");
  assert.equal(rebaseNote(run({ phase: "running", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"] } } })),
    "Resolving a conflict with NBF-1 in a.ts, b.ts, c.ts and 2 more", "three files are named, then how many more");
  assert.equal(rebaseNote(run({ phase: "finished", handedBack: "The pull requests keep getting feedback", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"], capped: 3 } } })),
    "The board's 3 rounds are used up before the merge with NBF-1 was resolved: Respond to review starts another", "the cap is named, not the conflict, while the run is handed back");
  assert.equal(rebaseNote(run({ phase: "finished", stackBase: { ...base, conflict: { head: "2222222bbbbbbbb", files: ["src/pool.ts"], capped: 3 } } })), null,
    "a parked run at the cap has no Respond to review to name");
});

test("a pull request's repository is read from its GitHub URL, and anything else names none", () => {
  assert.equal(repositoryOfPull("https://github.com/acme/nbl-ui-netbox/pull/12"), "nbl-ui-netbox");
  assert.equal(repositoryOfPull("https://github.com/acme/nbl-ui-netbox/issues/12"), null);
  assert.equal(repositoryOfPull("https://gitlab.com/acme/nbl-ui-netbox/pull/12"), null);
});

test("A11-154: a blocker lets go once its pull requests have merged, whatever state its ticket is in, and a canceled one at once (A11-497)", () => {
  const pulls = { "https://github.com/a11ign/agent-org/pull/1800": "merged" };
  const blocker = { key: "A11-144", state: "started", status: "In Progress", pulls };
  const waiting = (blockers: ViewEntry["blockers"], fields: Partial<ViewEntry> = {}) => run({ ticket: { key: "A11-145" }, phase: "queued", blockersDeclared: { [Object.keys(pulls)[0]]: { kind: "none" } }, ...fields, blockers });
  const started = waiting([blocker]);
  assert.deepEqual(waitsOn(started, [started]), [], "its pull request merged while its ticket is still In Progress (it said Refs)");
  assert.equal(runStatus(started, [started]), "queued");
  const marked = waiting([blocker], { waitMerged: ["A11-144"] });
  assert.deepEqual(waitsOn(marked, [marked]), [], "a blocker the planner marked to wait on lets go on its merge too");
  const withOpen = waiting([{ ...blocker, pulls: { ...pulls, "https://github.com/a11ign/agent-org/pull/1801": "open" } }]);
  assert.deepEqual(waitsOn(withOpen, [withOpen]).map((b) => b.key), ["A11-144"], "one merged and one still open holds the run");
  const noPull = waiting([{ ...blocker, pulls: {} }]);
  assert.deepEqual(waitsOn(noPull, [noPull]).map((b) => b.key), ["A11-144"], "no pull request is no merge");
  for (const state of ["canceled", "duplicate"]) {
    const gone = waiting([{ ...blocker, state, pulls: {} }]);
    assert.deepEqual(waitsOn(gone, [gone]), [], `a ${state} blocker lets go with no pull request merged: it will never finish (A11-497)`);
  }
  const stackable = waiting([{ ...blocker, branch: "a11-144-x", head: "b".repeat(40) }], { plannedRepo: "agent-org" });
  assert.deepEqual(stackedOn(stackable, [stackable]), [], "and the run is not stacked on a branch whose work is on the default branch");
});

const FLEET_PULL = "https://github.com/a11ign/screenreader-fleet/pull/71";

const CONTROL_PULL = "https://github.com/a11ign/control/pull/130";

/** A11-183 as the tracker gave it to A11-204 on 2026-10-24: In Progress, one pull request merged, its branch pushed. */
const A183 = { key: "A11-183", state: "started", status: "In Progress", branch: "a11-183-edge-pin", head: "c".repeat(40), pulls: { [FLEET_PULL]: "merged" } };

/**
 * A11-204, queued behind A11-183 in the fleet repository, with A11-183's merged pull request read as declaring nothing.
 * @param options the run's own fields and the ticket it waits on
 * @param options.fields the run's own fields, over the queued run
 * @param options.blocker the ticket it waits on, as the board read it: A11-183 by default
 */
const behind183 = ({ fields = {}, blocker = A183 }: BehindOptions = {}) =>
  run({ ticket: { key: "A11-204" }, phase: "queued", plannedRepo: "screenreader-fleet", blockers: [blocker as never], blockersDeclared: { [FLEET_PULL]: { kind: "none" } }, ...fields });

const blockerRun = (fields: Partial<ViewEntry>): ViewEntry => run({ ticket: { key: "A11-183" }, ...fields });

const heldWords = (dependent: ViewEntry, blocker: ViewEntry): string[] => [runStatus(dependent, [dependent, blocker]), waitNote(dependent, [dependent, blocker]) ?? ""];

function assertHeldByLiveRun(name: string, blocker: ViewEntry, word: string) {
  const dependent = behind183();
  assert.deepEqual(waitsOn(dependent, [dependent, blocker]).map((b) => b.key), ["A11-183"], `${name}: holds although its only pull request merged`);
  assert.deepEqual(heldWords(dependent, blocker), ["blocked", `Waits for A11-183 (${word})`], name);
  assert.deepEqual(stackedOn(dependent, [dependent, blocker]), [], `${name}: a branch whose earlier pull request merged is not stacked on`);
}

test("A11-206: a blocker whose ticket has a live run holds the run, whatever its pull requests so far did, and the card names where the run is", () => {
  const live: [string, ViewEntry, string][] = [
    ["running", blockerRun({ phase: "running" }), "running"],
    ["starting", blockerRun({ phase: "starting" }), "running"],
    ["queued", blockerRun({ phase: "queued" }), "queued"],
    ["a planning run", blockerRun({ phase: "running", plan: { model: "opus", effort: "max" } }), "planning"],
    ["a queued planning run", blockerRun({ phase: "queued", plan: { model: "opus", effort: "max" } }), "planning"],
    ["a queued review round", blockerRun({ phase: "queued", review: [{ url: FLEET_PULL }] }), "in a review round"],
    ["a running review round", blockerRun({ phase: "running", review: [{ url: FLEET_PULL }] }), "in a review round"],
    ["an agent waiting on a dialog", blockerRun({ phase: "running", waiting: true }), "waiting on a question"],
    ["a run parked on a question", blockerRun({ phase: "finished", workspace: "w1", outcome: { kind: "needs-human", reason: "which?" } }), "waiting on a question"],
  ];
  for (const [name, blocker, word] of live) {
    assertHeldByLiveRun(name, blocker, word);
  }
});

test("A11-206: a live run holds a blocker that is marked to wait for its merge, and the card says both", () => {
  const dependent = behind183({ fields: { waitMerged: ["A11-183"] } });
  const blocker = blockerRun({ phase: "running" });
  assert.equal(waitNote(dependent, [dependent, blocker]), "Waits for A11-183 (running) to merge");
  assert.equal(waitNote(behind183({ fields: { waitMerged: ["A11-183"], blockers: [{ ...A183, pulls: { [FLEET_PULL]: "open" } }] } }), [blocker]), "Waits for A11-183 (running) to merge", "with its pull request open too");
});

test("HEY-184: a blocker with a live run that has pushed its branch and no pull request is waited for, not stacked on, unless the run is recorded as stacked on it", () => {
  const dependent = behind183({ fields: {}, blocker: { ...A183, pulls: {} } });
  assert.deepEqual(stackedOn(dependent, [dependent, blockerRun({ phase: "running" })]), []);
  assert.equal(waitsOn(dependent, [dependent, blockerRun({ phase: "running" })]).length, 1);
  const stacked = behind183({ fields: { stackBase: { key: "A11-183", repo: "agent-org", branch: "a11-183-edge-pin", sha: "a".repeat(40) } }, blocker: { ...A183, pulls: {} } });
  assert.deepEqual(stackedOn(stacked, [stacked, blockerRun({ phase: "running" })]).map((base) => base.key), ["A11-183"]);
  assert.deepEqual(waitsOn(stacked, [stacked, blockerRun({ phase: "running" })]), []);
});

test("A11-206: a Talk session is not a live run: it is judged by the finished run it resumes", () => {
  const finished = blockerRun({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  const talking = blockerRun({ phase: "running", talk: true, talkFrom: finished });
  const dependent = behind183();
  assert.deepEqual(waitsOn(dependent, [dependent, talking]), [], "a Talk session on a finished run whose pull requests merged: released (A11-154)");
  const queuedTalk = blockerRun({ phase: "queued", talk: true, talkFrom: finished });
  assert.deepEqual(waitsOn(dependent, [dependent, queuedTalk]), [], "a queued one too");
  const parkedTalk = blockerRun({ phase: "running", talk: true, talkFrom: { ...finished, workspace: "w1" } });
  assert.deepEqual(heldWords(dependent, parkedTalk), ["blocked", "Waits for A11-183 (waiting on a question)"], "the run it resumes is parked on a question: that holds");
  const midRound = blockerRun({ phase: "running", talk: true, talkFrom: blockerRun({ phase: "running" }) });
  assert.equal(waitsOn(dependent, [dependent, midRound]).length, 1, "a session over a run that is itself live holds");
});

test("A11-206: a blocker whose merged pull request declared Partial: holds, until a pull request that closes it merges or the ticket is Done", () => {
  const step = { kind: "partial", remains: "step 1 of 2: the control pull request" } as const;
  const holdingStep = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step } } });
  assert.deepEqual(waitsOn(holdingStep, [holdingStep]).map((b) => b.key), ["A11-183"], "no live run, the ticket In Progress, one pull request merged and partial");
  assert.deepEqual(heldWords(holdingStep, blockerRun({ phase: "finished" })), ["blocked", "Waits for A11-183 (step 1 of 2 merged)"]);
  assert.equal(waitNote(behind183({ fields: { blockersDeclared: { [FLEET_PULL]: { kind: "partial", remains: "the control pull request" } } } }), []), "Waits for A11-183 (its last merged pull request is partial)", "a Partial: line that names no step");
  const withClosing = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step, [CONTROL_PULL]: { kind: "closes" } } }, blocker: { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "merged" } } });
  assert.deepEqual(waitsOn(withClosing, [withClosing]), [], "a later pull request with the closing keyword merged: released");
  const done = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step } }, blocker: { ...A183, state: "completed" } });
  assert.deepEqual(waitsOn(done, [done]), [], "the ticket is Done: released");
  const stillOpen = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step } }, blocker: { ...A183, branch: undefined, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } } });
  assert.deepEqual(waitsOn(stillOpen, [stillOpen]).map((b) => b.key), ["A11-183"], "the next step's pull request is open: still holds, as before");
  const stacked = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step } }, blocker: { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } } });
  assert.deepEqual(stackedOn(stacked, [stacked]), [], "and with its branch pushed it is still not stacked on: the board starts no new stack (HEY-184)");
  const alreadyStacked = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: step }, stackBase: { key: "A11-183", repo: "agent-org", branch: "a11-183-edge-pin", sha: "a".repeat(40) } }, blocker: { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } } });
  assert.deepEqual(stackedOn(alreadyStacked, [alreadyStacked]).map((base) => base.key), ["A11-183"], "a run recorded as stacked on it keeps its stack");
});

test("A11-206: a blocker's own finished run that declared Partial: and merged holds without any pull request body read, and releases once it closes or its ticket is Done", () => {
  const stalled = blockerRun({ phase: "finished", partial: "step 1 of 2: the control pull request", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" },
    declared: { kind: "partial", remains: "step 1 of 2: the control pull request", urls: [FLEET_PULL] } });
  const unread = behind183({ fields: { blockersDeclared: undefined } });
  assert.equal(runStatus(stalled), "needs-you", "the board shows that run as Needs you");
  assert.deepEqual(heldWords(unread, stalled), ["blocked", "Waits for A11-183 (step 1 of 2 merged)"], "before the sweep read a body");
  const read = behind183();
  assert.equal(waitsOn(read, [read, stalled]).length, 1, "and when the body read says nothing that overrules it");
  const closed = withoutKeys(stalled, "partial");
  assert.deepEqual(waitsOn(read, [read, closed]), [], "the run's own `Closes` merged: released");
  const completed = behind183({ fields: {}, blocker: { ...A183, state: "completed" } });
  assert.deepEqual(waitsOn(completed, [completed, stalled]), [], "Done");
});

test("A11-206: no live run and every pull request merged and read as complete: released even with the ticket In Progress (A11-154 stays)", () => {
  const dependent = behind183();
  assert.deepEqual(waitsOn(dependent, [dependent]), [], "a blocker the board holds no run for");
  assert.equal(runStatus(dependent, [dependent]), "queued");
  assert.equal(waitNote(dependent, [dependent]), null);
  const ended = blockerRun({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  assert.deepEqual(waitsOn(dependent, [dependent, ended]), [], "a blocker whose finished run is Completed");
  const refs = blockerRun({ phase: "finished", outcome: { kind: "needs-human", reason: "x" }, pullStates: {} });
  assert.deepEqual(waitsOn(dependent, [dependent, refs]), [], "a finished run that is not parked and whose ticket the tracker left In Progress holds nothing, as before");
  const withOpen = behind183({ fields: {}, blocker: { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" }, branch: undefined } });
  assert.equal(waitsOn(withOpen, [withOpen]).length, 1, "one pull request still open holds it");
});

test("A11-206: a blocker whose merged pull request is not read yet holds the run, and says so", () => {
  const unread = behind183({ fields: { blockersDeclared: undefined } });
  assert.deepEqual(waitsOn(unread, [unread]).map((b) => b.key), ["A11-183"]);
  assert.equal(waitNote(unread, [unread]), "Waits for A11-183 (its merged pull requests are not read yet)");
  const oneRead = behind183({ fields: {}, blocker: { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "merged" } } });
  assert.equal(waitNote(oneRead, [oneRead]), "Waits for A11-183 (its merged pull requests are not read yet)", "every merged pull request has to be read");
  const done = behind183({ fields: { blockersDeclared: undefined }, blocker: { ...A183, state: "completed" } });
  assert.deepEqual(waitsOn(done, [done]), [], "a Done blocker needs no read");
  const ended = blockerRun({ phase: "finished", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  assert.deepEqual(waitsOn(unread, [unread, ended]), [], "and a blocker whose own run is Completed needs none either");
});

function assertEndedBlockerLetsGo(state: string) {
  const gone = behind183({ fields: {}, blocker: { ...A183, state } });
  assert.deepEqual(waitsOn(gone, [gone, blockerRun({ phase: "running" })]), [], `a ${state} blocker lets go, with a live run too: the tracker's word that it will never finish wins (A11-497)`);
  assert.equal(waitNote(gone, [gone, blockerRun({ phase: "running" })]), null);
  assert.equal(releasedNote(gone), `Not waiting on A11-183: it was ${state === "canceled" ? "canceled" : "marked a duplicate"}, so it will never finish`);
}

test("A11-206: Done releases a blocker that has a live run, and one whose merged pull request declared Partial:", () => {
  const done = behind183({ fields: { blockersDeclared: { [FLEET_PULL]: { kind: "partial", remains: "step 1 of 2" } } }, blocker: { ...A183, state: "completed" } });
  assert.deepEqual(waitsOn(done, [done, blockerRun({ phase: "running" })]), [], "Done with a live run on the queue");
  assert.deepEqual(waitsOn(done, [done]), [], "Done with a partial declaration");
  for (const state of ["canceled", "duplicate"]) {
    assertEndedBlockerLetsGo(state);
  }
});
