import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { overlapWait } from "../board-view/file-holds/overlap-hold.ts";
import { overlapStackOf } from "../board-view/file-holds/overlap-stack.ts";
import { stackNote } from "../board-view/pull-status-and-notes/stack-notes.ts";
import { stackedOn, waitsOn } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import { keysWithStackAbove, stackedOnItNote } from "../board-view/steps/stack-wait.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { dropSettledOverlapStacks } from "../queue/waits/queue-overlap-stack.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { briefText } from "../worker-files/worker-files.ts";
import type { FinishedOptions } from "./overlap-stack-fixtures.types.ts";
import { regionClaimsOf } from "./region-claims.ts";

const REPO = "agent-org";
const SLUG = `a11ign/${REPO}`;
const pullOf = (number: number): string => fakePullUrl(SLUG, number);

/**
 * A finished run with one open pull request, which changes `files`.
 * @param key the ticket's key
 * @param number the number of the pull request
 * @param options the files the pull request changes, and the entry's fields that replace the defaults
 * @param options.files the files the pull request changes
 * @param options.over the entry's fields that replace the defaults
 */
const finishedWith = (key: string, number: number, options: FinishedOptions): Entry =>
  run(key, { phase: "finished", finishedAt: 5, outcome: { kind: "ready-pr", prs: [{ repo: REPO, url: pullOf(number) }] }, pullStates: { [pullOf(number)]: "open" }, pullFiles: { [pullOf(number)]: options.files }, ...options.over });

/**
 * A run on the queue: queued, for the project's repository, unless `over` says more.
 * @param key the ticket's key
 * @param over the entry's fields that replace the defaults
 */
function run(key: string, over: Record<string, unknown> = {}): Entry {
  return ({ ticket: { key, title: key, description: "", url: `https://linear.app/a11ign/issue/${key}`, branch: `admin/${key.toLowerCase()}` }, repos: [], model: "opus", effort: "high", phase: "queued", queuedAt: 1,
    projectRepo: REPO, ...over }) as unknown as Entry;
}

/**
 * A queued run that has an open pull request of its own, which changes `files`: a later step of a plan, or a requeued run.
 * @param key the ticket's key
 * @param number the number of the pull request
 * @param options the files the pull request changes, and the entry's fields that replace the defaults
 * @param options.files the files the pull request changes
 * @param options.over the entry's fields that replace the defaults
 */
const queuedWith = (key: string, number: number, options: FinishedOptions): Entry =>
  run(key, { opened: [{ repo: REPO, url: pullOf(number) }], pullStates: { [pullOf(number)]: "open" }, pullFiles: { [pullOf(number)]: options.files }, ...options.over });

const queueOf = (...entries: Entry[]): Queue => ({ entries, max: 6, paused: false }) as unknown as Queue;

const startedKeys = (queue: Queue): string[] => nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key);

test("HEY-184: two queued tickets with no plan paths whose open pull requests share a file: the second waits for the first to merge instead of stacking on it", () => {
  const first = finishedWith("A11-1", 11, { files: ["src/ticket-mode/queue-store/queue.ts", "src/other.ts"] });
  const second = queuedWith("A11-2", 12, { files: ["src/ticket-mode/queue-store/queue.ts", "src/other.ts"], over: { paths: [] } });
  const queue = queueOf(first, second);
  assert.deepEqual(startedKeys(queue), [], "the second does not start while the first's pull request is open");
  assert.equal(overlapWait(second, queue.entries)?.key, "A11-1", "it is held by the run it overlaps");
  assert.equal(overlapWait(second, queue.entries)?.path, "src/ticket-mode/queue-store/queue.ts");
  assert.equal(overlapStackOf(second, queue.entries), null, "and no stack is offered on it");
  assert.equal(waitNote(second, queue.entries), "Waits on A11-1 #11: both touch src/ticket-mode/queue-store/queue.ts, src/other.ts; still held: its pull request is not merged");
  const merged = { ...first, pullStates: { [pullOf(11)]: "merged" } } as Entry;
  assert.deepEqual(startedKeys(queueOf(merged, second)), ["A11-2"], "once the first's pull request has merged, the second starts");
  assert.equal(nextStarts(queueOf(merged, second), { load: 0, cores: 14 })[0].overlapStack, undefined, "alone, on the default branch");
});

test("HEY-184: a run already recorded as stacked on the run it overlaps keeps its stack: it starts on its branch, and its brief has it take the pull request step with no --base", () => {
  const first = finishedWith("A11-1", 11, { files: ["src/ticket-mode/queue-store/queue.ts", "src/other.ts"] });
  const recorded = { key: "A11-1", repo: REPO, branch: "admin/a11-1", head: null, url: pullOf(11), shared: "src/ticket-mode/queue-store/queue.ts", others: [] };
  const second = queuedWith("A11-2", 12, { files: ["src/ticket-mode/queue-store/queue.ts", "src/other.ts"], over: { paths: [], overlapStack: recorded } });
  const queue = queueOf(first, second);
  const [started, ...rest] = nextStarts(queue, { load: 0, cores: 14 });
  assert.deepEqual([started.ticket.key, rest.length], ["A11-2", 0], "the second starts at once, and the first is already worked");
  assert.deepEqual(started.overlapStack, recorded);
  const stacked = { ...started, phase: "starting" as const };
  assert.deepEqual(stackedOn(stacked, [first, stacked]).map(({ key, branch, url }) => [key, branch, url]), [["A11-1", "admin/a11-1", pullOf(11)]], "stackedOn gives the first's branch");
  assert.deepEqual(waitsOn(stacked, [first, stacked]), [], "and it waits for nothing");
  const text = briefText({ ticket: { ...stacked.ticket, status: "", statusOrder: 0, team: "A11", project: null, priority: 0, parent: null } as Ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { [REPO]: "/work/agent-org" },
    worktreeCommand: "node bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", stackedOn: stackedOn(stacked, [first, stacked]), overlapStack: started.overlapStack, drafts: false });
  for (const part of ["## Stack on the work you wait for", `- A11-1: ${pullOf(11)}, on branch \`admin/a11-1\``, "`node bin.ts ticket:worktree agent-org --from <branch>`", "take the pull request step below as written, with no `--base`",
    "A11-1 does not block this ticket. It changes `src/ticket-mode/queue-store/queue.ts`, which this ticket changes too"]) assert.ok(text.includes(part), part);
  assert.equal(text.includes("These tickets block this one"), false, "it does not say the base blocks the ticket");
});

test("A11-374: the run below is promoted, and its card and the stacked run's card say the stack (A11-370's priority and notes apply)", () => {
  const first = queuedWith("A11-1", 11, { files: ["src/a.ts"] });
  const second = finishedWith("A11-2", 12, { files: ["src/a.ts"], over: { overlapStack: { key: "A11-1", repo: REPO, branch: "admin/a11-1", head: null, url: pullOf(11), shared: "src/a.ts", others: [] }, stackBase: { key: "A11-1", repo: REPO, branch: "admin/a11-1", sha: "1".repeat(40) } } });
  const entries = [first, second];
  assert.ok(keysWithStackAbove(entries).has("A11-1"), "the base has a stack above it");
  assert.equal(stackedOnItNote(first, entries), "#12 (A11-2) is stacked on it");
  assert.equal(stackNote([{ key: "A11-1", url: pullOf(11), repo: REPO, branch: "admin/a11-1", head: null }], second.overlapStack), `Stacked on A11-1 #11 (overlaps \`src/a.ts\`)`);
  assert.equal(stackNote([{ key: "A11-1", url: pullOf(11), repo: REPO, branch: "admin/a11-1", head: null }], { ...present(second.overlapStack, "the overlap stack of the second run"), shared: null }), `Stacked on A11-1 #11 (same repository, files not known)`);
});

test("HEY-184: a ticket with no files known waits for a running ticket of its repository, even once it has pushed a branch, instead of stacking on it; in another repository it starts alone", () => {
  const running = run("A11-1", { phase: "running", startedAt: 2 });
  const waiting = run("A11-2", { queuedAt: 3 });
  assert.deepEqual(startedKeys(queueOf(running, waiting)), [], "the repository is claimed whole, and the running ticket has no branch to build on");
  assert.equal(waitNote(waiting, [running, waiting]), "Waits on A11-1: same repository, files not known; still held: it is at work");
  const pushed = { ...running, pushed: { repo: REPO, head: "a".repeat(40) } };
  assert.deepEqual(startedKeys(queueOf(pushed, waiting)), [], "a pushed branch is no base: it still waits");
  assert.equal(overlapStackOf(waiting, [pushed, waiting]), null);
  assert.equal(waitNote(waiting, [pushed, waiting]), "Waits on A11-1: same repository, files not known; still held: it is at work");
  const otherRepository = run("A11-3", { projectRepo: "lab" });
  assert.deepEqual(startedKeys(queueOf(running, otherRepository)), ["A11-3"], "another repository claims another repository");
});

test("HEY-184: a ticket with no files known that is recorded as stacked on a running ticket's pushed branch keeps its stack and starts", () => {
  const pushed = run("A11-1", { phase: "running", startedAt: 2, pushed: { repo: REPO, head: "a".repeat(40) } });
  const recorded = { key: "A11-1", repo: REPO, branch: "admin/a11-1", head: "a".repeat(40), url: null, shared: null, others: [] };
  const waiting = run("A11-2", { queuedAt: 3, overlapStack: recorded });
  const [started] = nextStarts(queueOf(pushed, waiting), { load: 0, cores: 14 });
  assert.deepEqual([started.ticket.key, started.overlapStack?.key, started.overlapStack?.head, started.overlapStack?.url, started.overlapStack?.shared], ["A11-2", "A11-1", "a".repeat(40), null, null]);
  const stacked = { ...started, phase: "starting" as const };
  assert.deepEqual(stackedOn(stacked, [pushed, stacked]).map(({ key, head, url }) => [key, head, url]), [["A11-1", "a".repeat(40), null]], "stacked on its branch alone, with no pull request yet");
  assert.equal(stackNote(stackedOn(stacked, [pushed, stacked]), started.overlapStack), "Stacked on A11-1 (branch `admin/a11-1`, no pull request yet) (same repository, files not known)");
});

test("A11-374: a ticket with no repository known claims nothing, and one with a plan claims its plan's paths and not its repository", () => {
  assert.equal(overlapWait(run("A11-2", { projectRepo: undefined }), [run("A11-1", { phase: "running" })]), null);
  const planned = run("A11-2", { paths: [`${REPO}:docs/readme.md`] });
  assert.equal(overlapWait(planned, [run("A11-1", { phase: "running", paths: [`${REPO}:src/a.ts`] })]), null, "two plans with different files do not meet");
});

test("HEY-184: a ticket's Region names what it claims when it has no plan and no pull request, and the claim is its own repository's unless the Region names a cloned one: it holds the run, which waits instead of stacking", () => {
  assert.deepEqual(regionClaimsOf("## Region\n\nagent-org ticket mode: `src/ticket-mode/queue-store/queue.ts` and `lab:docs/a.md`, `other:x/y.ts`.\n", [REPO, "lab"]), [":src/ticket-mode/queue-store/queue.ts", "lab:docs/a.md", ":x/y.ts"]);
  assert.deepEqual(regionClaimsOf("no region here", [REPO]), []);
  const below = finishedWith("A11-1", 11, { files: ["src/ticket-mode/queue-store/queue.ts", "src/other.ts"] });
  const overlapping = run("A11-2", { regionPaths: [":src/ticket-mode/queue-store/queue.ts", ":src/other.ts"] });
  assert.equal(overlapWait(overlapping, [below, overlapping])?.key, "A11-1", "its Region meets a file the run below changes, so it is held by that run");
  assert.equal(overlapWait(overlapping, [below, overlapping])?.path, "src/ticket-mode/queue-store/queue.ts");
  assert.equal(overlapStackOf(overlapping, [below, overlapping]), null, "and it is not stacked on it");
  assert.deepEqual(startedKeys(queueOf(below, overlapping)), [], "it does not start while the run below's pull request is open");
  const elsewhere = run("A11-3", { regionPaths: [":src/elsewhere.ts"] });
  assert.deepEqual(startedKeys(queueOf(below, elsewhere)), ["A11-3"], "a Region that meets no file starts without a hold");
  assert.equal(nextStarts(queueOf(below, elsewhere), { load: 0, cores: 14 })[0].overlapStack, undefined);
});

test("HEY-184: a ticket that overlaps two open pull requests waits for them instead of stacking on the most recently updated one", () => {
  const older = finishedWith("A11-1", 11, { files: ["src/a.ts", "src/b.ts"], over: { finishedAt: 10 } });
  const newer = finishedWith("A11-2", 12, { files: ["src/a.ts", "src/b.ts"], over: { finishedAt: 20 } });
  const waiting = queuedWith("A11-3", 13, { files: ["src/a.ts", "src/b.ts"] });
  const queue = queueOf(older, newer, waiting);
  assert.deepEqual(startedKeys(queue), [], "it starts on no base while either pull request is open");
  assert.equal(overlapStackOf(waiting, queue.entries), null);
  assert.equal(waitNote(waiting, queue.entries), "Waits on A11-1 #11: both touch src/a.ts, src/b.ts; still held: its pull request is not merged");
  const olderMerged = { ...older, pullStates: { [pullOf(11)]: "merged" } } as Entry;
  assert.deepEqual(startedKeys(queueOf(olderMerged, newer, waiting)), [], "one merged: the other still holds it");
  const newerMerged = { ...newer, pullStates: { [pullOf(12)]: "merged" } } as Entry;
  assert.deepEqual(startedKeys(queueOf(olderMerged, newerMerged, waiting)), ["A11-3"], "both merged: it starts");
});

test("HEY-184: a run recorded as stacked on one of two overlapping stacks keeps it, and is told the other's branch in its brief", () => {
  const recorded = { key: "A11-2", repo: REPO, branch: "admin/a11-2", head: null, url: pullOf(12), shared: "src/a.ts", others: [{ key: "A11-1", branch: "admin/a11-1" }] };
  const text = briefText({ ticket: { ...run("A11-3").ticket, status: "", statusOrder: 0, team: "A11", project: null, priority: 0, parent: null } as Ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { [REPO]: "/w" }, worktreeCommand: "w",
    prOpenCommand: "p", stackedOn: [{ key: "A11-2", url: pullOf(12), repo: REPO, branch: "admin/a11-2", head: null }], overlapStack: recorded });
  assert.ok(text.includes("A11-1 also touches files you will change, on branch `admin/a11-1`. Merge it into your branch only if your work needs it; otherwise leave it, and the board restacks you as the stack below merges."));
  const newer = finishedWith("A11-2", 12, { files: ["src/a.ts"], over: { finishedAt: 20 } });
  const [started] = nextStarts(queueOf(newer, queuedWith("A11-3", 13, { files: ["src/a.ts"], over: { overlapStack: recorded } })), { load: 0, cores: 14 });
  assert.equal(started.overlapStack?.key, "A11-2", "its recorded stack is kept");
  assert.deepEqual(started.overlapStack?.others, [{ key: "A11-1", branch: "admin/a11-1" }]);
});

test("A11-374: the overlap base is never waited for; once its pull request has merged the run is no longer stacked on it, and the stack is kept for the restack", () => {
  const below = finishedWith("A11-1", 11, { files: ["src/a.ts"] });
  const stack = { key: "A11-1", repo: REPO, branch: "admin/a11-1", head: null, url: pullOf(11), shared: "src/a.ts", others: [] };
  const above = run("A11-2", { phase: "running", startedAt: 6, overlapStack: stack });
  assert.deepEqual(waitsOn(above, [below, above]), []);
  assert.deepEqual(stackedOn(above, [below, above]).map(({ key }) => key), ["A11-1"], "stacked while the base's pull request is open");
  const merged = { ...below, pullStates: { [pullOf(11)]: "merged" } } as Entry;
  assert.deepEqual(stackedOn(above, [merged, above]), [], "and not once it has merged: the base's own pull requests say so");
  assert.equal(dropSettledOverlapStacks(queueOf(merged, above)).entries[1].overlapStack?.key, "A11-1", "a run that started keeps its stack, which the restack finds its branch by");
  const queued = run("A11-3", { overlapStack: stack });
  assert.equal(dropSettledOverlapStacks(queueOf(merged, queued)).entries[1].overlapStack, undefined, "a queued run is decided again once its base has merged");
  assert.equal(dropSettledOverlapStacks(queueOf(queued)).entries[0].overlapStack, undefined, "or its run has left the queue");
  assert.equal(dropSettledOverlapStacks(queueOf({ ...below, trackerState: "completed" } as Entry, queued)).entries[1].overlapStack, undefined, "or its ticket has ended");
  assert.equal(dropSettledOverlapStacks(queueOf(below, queued)).entries[1].overlapStack?.key, "A11-1", "and keeps it while the base's pull request is open");
});

test("HEY-184: overlapping tickets do not start together in one pass: they wait for the pull request below to merge, then the second starts and the third waits for it, never stacked", () => {
  const below = finishedWith("A11-1", 11, { files: ["src/a.ts", "src/b.ts"] });
  const second = run("A11-2", { regionPaths: [":src/a.ts", ":src/b.ts"], queuedAt: 2 });
  const third = run("A11-3", { regionPaths: [":src/a.ts", ":src/b.ts"], queuedAt: 3 });
  assert.deepEqual(startedKeys(queueOf(below, second, third)), [], "neither is stacked on the pull request below: both wait for it to merge");
  const merged = { ...below, pullStates: { [pullOf(11)]: "merged" } } as Entry;
  const queue = queueOf(merged, second, third);
  assert.deepEqual(startedKeys(queue), ["A11-2"], "once it has merged, the second starts alone, and the third waits for it");
  assert.equal(waitNote(third, [...queue.entries, { ...second, phase: "starting" } as Entry]), "Waits on A11-2: both touch src/a.ts, src/b.ts; still held: its pull request is not merged");
  const pushed = { ...second, phase: "running", startedAt: 9, pushed: { repo: REPO, head: "d".repeat(40) } } as Entry;
  assert.deepEqual(startedKeys(queueOf(merged, pushed, third)), [], "even once the second has pushed a branch, the third does not stack on it");
});

test("HEY-184: a ticket that names no file overlaps the runs at work in its repository, not every pull request open in it, and waits for them instead of stacking", () => {
  const readOpen = finishedWith("A11-1", 11, { files: ["src/a.ts"] });
  const unreadOpen = finishedWith("A11-3", 13, { files: [], over: { pullFiles: undefined } });
  const planless = run("A11-2");
  assert.deepEqual(startedKeys(queueOf(readOpen, planless)), ["A11-2"], "a finished run's pull request whose files are read is no one it can compare with");
  assert.equal(nextStarts(queueOf(readOpen, planless), { load: 0, cores: 14 })[0].overlapStack, undefined, "so it starts alone");
  assert.deepEqual(startedKeys(queueOf(unreadOpen, planless)), ["A11-2"], "and one whose files are not read yet holds it for no read");
  const working = run("A11-4", { phase: "running", startedAt: 2, pushed: { repo: REPO, head: "c".repeat(40) } });
  assert.deepEqual(startedKeys(queueOf(readOpen, working, planless)), [], "a run at work in its repository holds it, even with its branch pushed: it waits and does not stack");
  assert.equal(overlapWait(planless, [readOpen, working, planless])?.key, "A11-4");
});

test("HEY-462: a ticket's Region claims a quoted path, under its key when that repository is cloned and as the run's own when not", () => {
  const description = "## Region\n\n- `lab:docs/My File.md`\n- `other:docs/My README.md`\n- `src/a.ts`\n";
  assert.deepEqual(regionClaimsOf(description, [REPO, "lab"]), [":src/a.ts", "lab:docs/My File.md", ":docs/My README.md"]);
});
