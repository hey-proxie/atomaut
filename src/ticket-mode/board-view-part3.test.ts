/**
 * Split out of `src/ticket-mode/board-view.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import * as boardView from "./board-view.ts";
import * as pullStatusAndNotes from "./board-view/pull-status-and-notes.ts";
import { selectable, type ViewEntry } from "./board-view/view-types-and-filters.ts";
import { cutListNote, footprintOf, overlapWait, pathsOverlap } from "./board-view/overlap-hold.ts";
import {
  hasEdit, isParked, runActions, runStatus, statusCounts, waitsOn, waitNote, stackedOn,
  workingNote, type ViewPublish,
} from "./board-view/pull-status-and-notes.ts";
import { clockOf } from "./board-view/update-banner.ts";
import { BACKGROUND_WAIT_MS } from "./board-view/wait-deadline.ts";
import { reasonOf } from "./board-view/run-reason.ts";
import { terminalOpenHref, reviewLinesOf, unlistedPulls } from "./board-view.ts";
import { claimWarning, pullReviewText, type PullRead } from "./board-view/pull-review-state.ts";
import { REGION_EXEMPT } from "../pr-open-region.ts";
import { ACCEPTANCE_DIR } from "../acceptance-file.ts";
import { CHANGESET_SCAFFOLD, SCAFFOLD_DIRS } from "../scaffold-dirs.ts";
import { withoutKeys } from "../lib/without-keys.ts";

import {
  A183, CONTROL_PULL, FLEET_PULL, FORBIDDEN, TICKETS, behind183, blockerRun, heldWords,
  holdAndWait, holderOf, pulled, read, run, shipped, ticketOf, waitingOn,
} from "./board-view.test.support.ts";

test("A11-91: a run holding a worker's proposed edit offers Apply and Discard, and its Dismiss says the proposal goes too", () => {
  const edit = { why: "the title says the wrong thing", title: "Right title", base: { title: "Wrong title", description: "" } };
  const proposed = run({ outcome: { kind: "checked", reason: "nothing to change", edit } as ViewEntry["outcome"] });
  assert.equal(hasEdit(proposed), true);
  assert.deepEqual(runActions(proposed), ["apply-edit", "discard-edit", "dismiss"]);
  const parked = run({ workspace: "w1", outcome: { kind: "needs-human", reason: "which title?", edit } as ViewEntry["outcome"] });
  assert.deepEqual(runActions(parked), ["close", "apply-edit", "discard-edit", "dismiss"], "a parked run that proposes an edit offers Apply too");
  const done = run({ outcome: { kind: "done", reason: "verified", evidence: ["e"], edit } as ViewEntry["outcome"] });
  assert.deepEqual(runActions(done), ["apply-edit", "discard-edit", "dismiss"], "a completed run's proposal is applied after completion");
  assert.equal(hasEdit(run({ outcome: { kind: "checked", reason: "r" } as ViewEntry["outcome"] })), false);
});

test("a finished run being published offers no Dismiss until the publish run has ended, and a queued or live run never offers it", () => {
  const publish: ViewPublish = { keys: ["NBF-1"], phase: "running" };
  assert.deepEqual(runActions(shipped(), publish), ["respond", "talk"], "the publish run is posting its pull requests");
  assert.deepEqual(runActions(shipped(), { ...publish, phase: "finished" }), ["respond", "talk", "dismiss"]);
  assert.deepEqual(runActions(shipped(), { ...publish, keys: ["NBF-2"] }), ["respond", "talk", "dismiss"], "another run's publish holds nothing here");
  assert.equal(runActions(run({ phase: "queued" })).includes("dismiss"), false);
  assert.equal(runActions(run({ phase: "running", workspace: "w1" })).includes("dismiss"), false);
});

test("A11-80: a running run whose worker wrote working is In progress, not Needs you, with its reason as its note, and stalled says so", () => {
  const working = { ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", working: { reason: "the roll is still running" } } satisfies ViewEntry;
  assert.equal(runStatus(working), "working", "In progress");
  assert.equal(statusCounts([working]).get("needs-you"), 0);
  assert.equal(isParked(working), false, "it holds its workspace as a live run, not parked");
  assert.deepEqual(workingNote(working), { text: "the roll is still running", stalled: false, waiting: false });
  const stalled = { ...working, working: { reason: "the roll is still running", stalled: true } };
  assert.equal(runStatus(stalled), "working", "a stall is flagged, not a status change");
  assert.deepEqual(workingNote(stalled), { text: "Stalled: idle with no newer outcome since it said: the roll is still running", stalled: true, waiting: false });
  assert.equal(workingNote({ ticket: { key: "NBF-1" }, phase: "running" }), null);
  assert.equal(workingNote({ ...working, phase: "finished" }), null, "a finished run's note is its outcome's");
});

test("A11-85: a stall the pane's background work caused says so, with the reason the board gave, and an idle stall keeps its own words", () => {
  const working = { ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", working: { reason: "the fleet patch runs detached", stalled: true, stallReason: "background work gone" } } satisfies ViewEntry;
  assert.deepEqual(workingNote(working), { text: "Stalled: background work gone since it said: the fleet patch runs detached", stalled: true, waiting: false }, "POSITIVE: the background stall says the work is gone");
  const idle = { ...working, working: { reason: "the fleet patch runs detached", stalled: true } };
  assert.deepEqual(workingNote(idle), { text: "Stalled: idle with no newer outcome since it said: the fleet patch runs detached", stalled: true, waiting: false }, "CONTROL: a stall with no reason keeps the idle words");
  const unstalled = { ...working, working: { reason: "the fleet patch runs detached", stallReason: "background work gone" } };
  assert.deepEqual(workingNote(unstalled), { text: "the fleet patch runs detached", stalled: false, waiting: false }, "CONTROL: a reason with no stall is only the note");
});

test("A11-236: a waiting run reads Waiting on background work, with how long when it is given the time, the job it named in place of its reason, and a stall past the bound names the job", () => {
  const run = (working: NonNullable<ViewEntry["working"]>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", working });
  const waiting = run({ reason: "two shells run", at: 1000, waiting: true, waitingOn: "the fleet captures on three boxes" });
  const until = `, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`;
  assert.deepEqual(workingNote(waiting, 1000 + 54 * 60_000), { text: `Waiting on background work for 54 min: the fleet captures on three boxes${until}`, stalled: false, waiting: true });
  assert.equal(workingNote(waiting, 1000 + 88 * 60_000)?.text, `Waiting on background work for 1 h 28 min: the fleet captures on three boxes${until}`, "worded like the board's other durations");
  assert.equal(workingNote(waiting)?.text, `Waiting on background work: the fleet captures on three boxes${until}`, "without a time there is no duration");
  assert.equal(workingNote(run({ reason: "two shells run", at: 1000, waiting: true }), 1000 + 5 * 60_000)?.text, `Waiting on background work for 5 min: two shells run${until}`, "with no job named it quotes the reason");
  assert.equal(runStatus(waiting), "waiting", "the run is Waiting, not In progress (A11-272)");
  const stalled = run({ reason: "two shells run", at: 1000, stalled: true, stallReason: "waited past 2026-10-24T23:00:00.000Z on the fleet captures on three boxes" });
  assert.deepEqual(workingNote(stalled, 1e9), { text: "Stalled: waited past 2026-10-24T23:00:00.000Z on the fleet captures on three boxes since it said: two shells run", stalled: true, waiting: false });
  assert.equal(reasonOf(waiting, 1000 + 54 * 60_000).line, `Waiting on background work for 54 min: the fleet captures on three boxes${until}`, "the card's reason line carries it");
});

test("A11-245: a run that declared a wait reads exactly what the board last read of it, not Stalled, whatever the time; a stalled one names what it waited on", () => {
  const run = (working: NonNullable<ViewEntry["working"]>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", working });
  const text = "Waiting on fleet job fj-1 (4 of 6 pages, about 20 min)";
  const waiting = run({ reason: "the capture runs on the fleet", at: 1000, waiting: true, waitText: text });
  const shown = `${text}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`;
  assert.deepEqual(workingNote(waiting), { text: shown, stalled: false, waiting: true });
  assert.deepEqual(workingNote(waiting, 1000 + 5 * 60 * 60_000), { text: shown, stalled: false, waiting: true }, "the stored text is the card's: no duration is added from a clock, and the deadline is the one it was due at");
  assert.equal(reasonOf(waiting, 1000 + 54 * 60_000).line, shown, "the card's reason line carries it");
  assert.equal(runStatus(waiting), "waiting", "the run is Waiting, not In progress (A11-272)");
  const several = "Waiting on fleet job fj-1 (done); CI run a11ign/x#9 (running, 3 of 5 jobs)";
  assert.equal(workingNote(run({ reason: "r", at: 1000, waiting: true, waitText: several }))?.text, `${several}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`, "several items are one line");
  const unreadable = "Waiting on fleet job fj-1 (could not read it: ssh: connection refused)";
  assert.equal(workingNote(run({ reason: "r", at: 1000, waiting: true, waitText: unreadable }))?.text, `${unreadable}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`, "an unreadable item says so");
  const stalled = run({ reason: "the capture runs", at: 1000, stalled: true, waitText: text, stallReason: "waited past 2026-10-25T12:00:00.000Z on fleet job fj-1" });
  assert.deepEqual(workingNote(stalled), { text: "Stalled: waited past 2026-10-25T12:00:00.000Z on fleet job fj-1 since it said: the capture runs", stalled: true, waiting: false });
  assert.deepEqual(workingNote(run({ reason: "woken, nothing newer yet", at: 1000, waitText: text })), { text: "woken, nothing newer yet", stalled: false, waiting: false }, "a note that is not waiting reads as its reason, whatever text it holds");
});

test("A11-82: paths overlap only in one repository: equal, or a directory that holds the other; sibling directories and other repositories do not", () => {
  assert.equal(pathsOverlap("agent-org:src/ticket-mode/pool.ts", "agent-org:src/ticket-mode/pool.ts"), true);
  const cases: [string, string, boolean, string?][] = [
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-mode/pool.ts", true, "a directory holds its file"],
    ["agent-org:src/ticket-mode/pool.ts", "agent-org:src/", true, "the directory holds the file on either side"],
    ["agent-org:src/", "agent-org:src/ticket-mode/", true, "one directory inside another"],
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-port/", false, "sibling directories"],
    ["agent-org:src/ticket-mode/pool", "agent-org:src/ticket-mode/pool.ts", false, "a name is not a prefix of another"],
    ["agent-org:src/ticket-mode/pool.ts", "agent-org:src/ticket-mode/pool.ts/", false, "a file is not a directory"],
    ["agent-org:src/a.ts", "nbl-ui-netbox:src/a.ts", false, "different repositories never overlap"],
    ["agent-org:src/ticket-mode/pool.ts", "nbl-ui-netbox:src/ticket-mode/pool.ts", false, "and only that repository"],
  ];
  for (const [a, b, overlap, why] of cases) assert.equal(pathsOverlap(a, b), overlap, why);
});

test("A11-117: a pull request whose file list was cut short holds only the files listed, so a run that touches none of them is not held", () => {
  const url = "https://github.com/a11ign/agent-org/pull/3";
  const cut = holderOf("APP-1", { phase: "finished", outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: ["src/a.ts", ""] } });
  assert.deepEqual(footprintOf(cut), ["agent-org:src/a.ts"], "the empty name is no file");
  const waiting = waitingOn(["agent-org:docs/unrelated.md"]);
  assert.equal(overlapWait(waiting, [cut, waiting]), null, "a path it was not listed in is not held: the files past the list are unknown, not untouched");
  assert.equal(cutListNote(waiting, [cut, waiting]), "APP-1 #3 lists only part of its changed files, so a clash in the rest shows only as a conflict on the pull request.");
  const overlapping = waitingOn(["agent-org:src/a.ts"]);
  assert.deepEqual(overlapWait(overlapping, [cut, overlapping]), { key: "APP-1", pull: "3", path: "src/a.ts", overlaps: [{ path: "src/a.ts", folderOf: null, folder: null }] }, "a file it lists still holds the run");
  assert.equal(cutListNote(overlapping, [cut, overlapping]), cutListNote(waiting, [cut, waiting]), "the note is the same whatever the path");
  assert.equal(overlapWait(waitingOn(["nbl-ui-netbox:docs/unrelated.md"]), [cut]), null, "another repository is not");
  assert.equal(cutListNote(waitingOn(["nbl-ui-netbox:docs/unrelated.md"]), [cut]), null, "and its cut list is no note for that repository");
  assert.equal(cutListNote(waitingOn([]), [cut]), null, "a run with no paths declared has no note");
  assert.equal(cutListNote(waitingOn(["agent-org:.acceptance/admin~a11-2.md"]), [cut]), null, "a run whose paths are only scaffolding contests nothing, so it has no note");
  assert.equal(pathsOverlap("agent-org:", "agent-org:src/a.ts"), false, "an empty name is no path, so it overlaps nothing");
});

test("A11-117: a run's footprint and its hold leave out the scaffolding of .acceptance/ and .changeset/, in the plan and in its pull requests, and keep the source", () => {
  const url = "https://github.com/a11ign/agent-org/pull/4";
  const run = holderOf("APP-1", {
    phase: "finished",
    paths: ["agent-org:.acceptance/", "agent-org:.acceptance/admin~a11-1.md", "agent-org:.changeset/", "agent-org:.changeset/brave-fox.md", "agent-org:src/a.ts", "agent-org:docs/.acceptance/x.md"],
    outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [".acceptance/admin~a11-1.md", ".changeset/brave-fox.md", "src/b.ts"] },
  });
  assert.deepEqual(footprintOf(run), ["agent-org:src/a.ts", "agent-org:docs/.acceptance/x.md", "agent-org:src/b.ts"], "only the scaffolding at the root is left out");
  const scaffoldOnly = waitingOn([".acceptance/", ".changeset/", ".acceptance/admin~a11-2.md", ".changeset/calm-owl.md"].map((path) => `agent-org:${path}`));
  assert.equal(overlapWait(scaffoldOnly, [run, scaffoldOnly]), null, "a run whose paths are only scaffolding is not held, though the other run holds the same directories");
  assert.equal(overlapWait(waitingOn(["agent-org:.acceptance/admin~a11-1.md"]), [run]), null, "a ticket's own file is not held, though the other run listed it");
  assert.equal(overlapWait(waitingOn(["agent-org:src/b.ts"]), [run])?.path, "src/b.ts", "a source file a pull request changes holds the run that touches it");
});

test("A11-117: the board and the Region read one list of scaffolding directories, and the Region still exempts each of them", () => {
  assert.deepEqual(SCAFFOLD_DIRS, [ACCEPTANCE_DIR, CHANGESET_SCAFFOLD], "the acceptance directory is the one the acceptance file lives in");
  assert.deepEqual(SCAFFOLD_DIRS.map((dir) => REGION_EXEMPT.some(({ entry }) => entry === dir)), [true, true], "dropping either from REGION_EXEMPT fails here");
});

test("A11-117: a shared file a run lists still holds the run beside it, and the note names that file", () => {
  const url = "https://github.com/a11ign/agent-org/pull/7";
  const live = holderOf("APP-1", { phase: "finished", paths: ["agent-org:eslint.config.ts"], outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [] } });
  const waiting = waitingOn(["agent-org:eslint.config.ts"]);
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1 #7: both touch eslint.config.ts");
  assert.equal(runStatus(waiting, [live, waiting]), "blocked");
});

test("A11-117: two tickets that each list .acceptance/, .changeset/ and eslint.config.ts are held only by the shared file, and the note names it", () => {
  const url = "https://github.com/a11ign/agent-org/pull/7";
  const paths = ["agent-org:.acceptance/", "agent-org:.changeset/", "agent-org:eslint.config.ts"];
  const live = holderOf("APP-1", { phase: "finished", paths, outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [] } });
  const waiting = waitingOn(paths);
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1 #7: both touch eslint.config.ts", "named as the shared file, never the directory");
  assert.equal(runStatus(waiting, [live, waiting]), "blocked");
  const unshared = waitingOn(["agent-org:.acceptance/", "agent-org:.changeset/", "agent-org:src/a.ts"]);
  assert.equal(waitNote(unshared, [live, unshared]), null, "the same directories and no shared file: it starts");
});

test("A11-82: a run's footprint is its plan's paths and the files each open pull request changes, in that pull request's repository", () => {
  const run = holderOf("APP-1", {
    phase: "finished", paths: ["agent-org:src/a.ts"], outcome: { kind: "draft-pr", prs: [pulled("https://github.com/a11ign/agent-org/pull/9"), pulled("https://github.com/a11ign/lab/pull/3", "lab")] },
    pullStates: {}, pullFiles: { "https://github.com/a11ign/agent-org/pull/9": ["src/b.ts"], "https://github.com/a11ign/lab/pull/3": ["x.ts"] },
  });
  assert.deepEqual(footprintOf(run), ["agent-org:src/a.ts", "agent-org:src/b.ts", "lab:x.ts"]);
  const merged = { ...run, pullStates: { "https://github.com/a11ign/agent-org/pull/9": "merged" as const } };
  assert.deepEqual(footprintOf(merged), ["agent-org:src/a.ts", "lab:x.ts"], "a merged pull request's files no longer count");
});

test("A11-82: a queued run waits on a path a live run holds in its repository, names it, and starts once nothing holds it", () => {
  const live = holderOf("APP-1", { phase: "running", paths: ["agent-org:src/ticket-mode/"] });
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool.ts"]);
  assert.deepEqual(overlapWait(waiting, [live, waiting]), { key: "APP-1", pull: null, path: "src/ticket-mode/pool.ts", overlaps: [{ path: "src/ticket-mode/pool.ts", folderOf: "APP-1", folder: "src/ticket-mode/" }] });
  assert.equal(runStatus(waiting, [live, waiting]), "blocked");
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1: both touch src/ticket-mode/pool.ts; a folder claim, not a shared file: narrow APP-1's `src/ticket-mode/` in its plan");
  assert.equal(overlapWait(waiting, [waiting]), null, "a queued run holds nothing");
  assert.equal(runStatus(waiting, [waiting]), "queued");
  const other = waitingOn(["agent-org:src/ticket-port/a.ts"]);
  assert.equal(overlapWait(other, [live, other]), null, "a path it does not share does not wait");
});

test("A11-82: a finished run holds its footprint while its pull request is open, with the number the reason names, and frees it once the pull request merges", () => {
  const url = "https://github.com/a11ign/agent-org/pull/1736";
  const { hold: draft, wait: waiting } = holdAndWait(url, "agent-org:src/ticket-mode/pool.ts", []);
  assert.equal(waitNote(waiting, [draft, waiting]), "Waits on APP-1 #1736: both touch src/ticket-mode/pool.ts");
  const merged = { ...draft, pullStates: { [url]: "merged" as const } };
  assert.equal(overlapWait(waiting, [merged, waiting]), null);
  assert.equal(overlapWait(waiting, [{ ...draft, pullStates: { [url]: "closed" as const } }, waiting]), null, "closed unmerged frees it too");
  const feedbackOnly = holderOf("APP-3", { phase: "finished", paths: [], outcome: { kind: "checked" }, pullFiles: { [url]: ["src/ticket-mode/pool.ts"] } });
  assert.equal(overlapWait(waiting, [feedbackOnly, waiting]), null, "a finished run with no open pull request holds nothing");
});

test("A11-82: a run whose ticket ended holds nothing, and a queued review round holds the paths of the pull request it continues", () => {
  const url = "https://github.com/a11ign/agent-org/pull/2";
  const waiting = waitingOn(["agent-org:src/a.ts"]);
  const canceled = holderOf("APP-1", { phase: "finished", paths: ["agent-org:src/a.ts"], trackerState: "canceled", outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullStates: {} });
  assert.equal(overlapWait(waiting, [canceled, waiting]), null, "a canceled ticket's run is done with its pull request, whatever GitHub says");
  const round = holderOf("APP-1", { phase: "queued", paths: ["agent-org:src/a.ts"], review: [pulled(url)] });
  assert.deepEqual(overlapWait(waiting, [round, waiting]), { key: "APP-1", pull: "2", path: "src/a.ts", overlaps: [{ path: "src/a.ts", folderOf: null, folder: null }] }, "a queued review round still has its pull request open");
});

test("A11-82: a run is not held by its own blockers, by a run that is blocked by it, or by a review round, planning run or unread plan", () => {
  const live = holderOf("APP-1", { phase: "running", paths: ["agent-org:src/a.ts"] });
  const shared = ["agent-org:src/a.ts"];
  assert.equal(overlapWait(waitingOn(shared, { blockers: [{ key: "APP-1", state: "started", status: "In Progress", pulls: {} }] }), [live]), null, "its own blocker");
  assert.equal(overlapWait(waitingOn(shared), [holderOf("APP-1", { phase: "running", paths: shared, blockers: [{ key: "APP-2", state: "unstarted", status: "Todo", pulls: {} }] })]), null,
    "a run that is blocked by it");
  assert.equal(overlapWait(waitingOn(shared, { review: [pulled("https://github.com/a11ign/agent-org/pull/1")] }), [live]), null, "a review round is never held");
  assert.equal(overlapWait(waitingOn(shared, { plan: { model: "opus", effort: "max" } }), [live]), null, "a planning run is never held");
  assert.equal(overlapWait(waitingOn(undefined as unknown as string[]), [live]), null, "a run whose plan is not read yet is not held by a path");
  assert.equal(overlapWait(waitingOn([]), [live]), null, "a run whose plan declares no paths is not held by one");
  assert.equal(overlapWait(waitingOn(shared), [holderOf("APP-1", { phase: "queued", paths: shared })]), null, "a queued run holds nothing");
});

test("a run's terminal opens the page's worker link for its connection, with the plain address encoded in it, for a connection of any name", () => {
  const plain = "http://127.0.0.1:7318/?ws=w3&pane=w3%3Ap1&view=terminal";
  assert.equal(terminalOpenHref({ name: "work", kind: "local" }, plain), "/c/work/terminal?link=http%3A%2F%2F127.0.0.1%3A7318%2F%3Fws%3Dw3%26pane%3Dw3%253Ap1%26view%3Dterminal");
  assert.equal(terminalOpenHref({ name: "my box", kind: "ssh" }, plain).startsWith("/c/my%20box/terminal?link="), true);
});

test("a new-ticket request needs its text, and grill needs a terminal; the body carries only the choices made", () => {
  assert.deepEqual(boardView.writerStart({ request: "  ", mode: "quick" }, { grill: true }), { enabled: false, reason: "Write what the ticket is for, in plain words" });
  assert.deepEqual(boardView.writerStart({ request: "x", mode: "grill" }, { grill: false }), { enabled: false, reason: "Grill needs a terminal: name tickets.terminal in the host file" });
  assert.deepEqual(boardView.writerStart({ request: "x", mode: "grill" }, { grill: true }), { enabled: true, reason: null });
  assert.deepEqual(boardView.writerBody({ request: "  Show requests  ", mode: "quick", project: "", repo: "nbl-ui-netbox", goal: "Keep honest", priority: "high", parent: " " }),
    { request: "Show requests", mode: "quick", repo: "nbl-ui-netbox", goal: "Keep honest", priority: "high" });
});

test("A11-199: the body names the placement when the form does: auto sends no choices, manual sends the ones made, and a form with none sends the choices alone", () => {
  const choices = { request: " Show requests ", mode: "quick", project: "Board", repo: "nbl-ui-netbox", goal: "", priority: "low", parent: " A11-12 " };
  assert.deepEqual(boardView.writerBody({ ...choices, placement: "auto" }), { request: "Show requests", mode: "quick", placement: "auto" }, "auto: the writer chooses, so no choice is sent");
  assert.deepEqual(boardView.writerBody({ ...choices, placement: "manual" }),
    { request: "Show requests", mode: "quick", placement: "manual", project: "Board", repo: "nbl-ui-netbox", priority: "low", parent: "A11-12" }, "manual: the choices made, as given");
  assert.deepEqual(boardView.writerBody({ request: "x", mode: "grill", placement: "manual" }), { request: "x", mode: "grill", placement: "manual" }, "manual with every choice left unset sends none");
  assert.equal("placement" in boardView.writerBody(choices), false, "a form that names no placement sends none, as before");
});

test("the goals and projects the form offers are those the listed tickets carry, once each and sorted", () => {
  const tickets = [
    { ...ticketOf("A-1"), project: "Visual", labels: [{ name: "Keep honest", group: "Goal" }, { name: "Bucket: Board", group: "Bucket" }] },
    { ...ticketOf("A-2"), project: "Board", labels: [{ name: "Keep honest", group: "Goal" }, { name: "Speed", group: "Goal" }] },
    { ...ticketOf("A-3"), project: null },
  ];
  assert.deepEqual(boardView.goalNames(tickets), ["Keep honest", "Speed"]);
  assert.deepEqual(boardView.projectNames(tickets), ["Board", "Visual"]);
});

test("a run offers Stop while it is not finished, Dismiss once it is finished, and Open terminal while its agent works", () => {
  assert.deepEqual(boardView.writerRunActions({ phase: "running", workspace: "w1" }), { stop: true, dismiss: false, terminal: true });
  assert.deepEqual(boardView.writerRunActions({ phase: "queued" }), { stop: true, dismiss: false, terminal: false });
  assert.deepEqual(boardView.writerRunActions({ phase: "creating", workspace: "w1" }), { stop: true, dismiss: false, terminal: false }, "its tickets are being made: no agent to open");
  assert.deepEqual(boardView.writerRunActions({ phase: "finished", workspace: "w1" }), { stop: false, dismiss: true, terminal: false });
});

test("a run shows its status in the words the board uses, and the request's model and effort", () => {
  assert.deepEqual(Object.values(boardView.WRITER_STATUS_LABEL), ["Queued", "Writing", "Waiting for you", "Done", "Failed"]);
  assert.equal(boardView.writerChoiceLabel({ model: "opus", effort: "high" }), "opus/high");
  assert.equal(boardView.writerChoiceLabel({}), "", "a run queued before the choice was stamped names none");
});

test("A11-106: a finished run shows what its stacked pull requests need said of their bases, and no other run does", () => {
  const note = "Needs retarget: https://github.com/a11ign/agent-org/pull/1749 still targets nbf-1-fit, whose branch is gone: retarget it by hand";
  const finished = { ticket: { key: "NBF-2" }, phase: "finished", retargets: { "https://github.com/a11ign/agent-org/pull/1749": note } } as ViewEntry;
  assert.equal(pullStatusAndNotes.retargetNote(finished), note);
  assert.equal(pullStatusAndNotes.retargetNote({ ...finished, phase: "running" } as ViewEntry), null, "a running run says nothing of its bases");
  assert.equal(pullStatusAndNotes.retargetNote({ ticket: { key: "NBF-3" }, phase: "finished" } as ViewEntry), null, "a run with no note says nothing");
  assert.equal(runStatus(finished), runStatus({ ticket: { key: "NBF-2" }, phase: "finished" } as ViewEntry), "the run's status does not change for the note");
});

test("A11-119: a pull request's review state reads as the board words it, for each state the pool can read", () => {
  const cases: [string, PullRead | null][] = [
    ["review state not read", null],
    ["awaiting review at 91bf0677", read()],
    ["reviewing", read({ reviewing: true })],
    ["changes requested at 68bd2e8d, new head 91bf0677 not yet reviewed", read({ earlier: { head: "68bd2e8daaaa", word: "changes requested" } })],
    ["changes requested at 91bf0677", read({ verdict: "changes requested" })],
    ["approved at 91bf0677", read({ verdict: "approved" })],
    ["dismissed at 91bf0677", read({ verdict: "dismissed" })],
    ["waiting for checks at 91bf0677", read({ settled: false })],
    ["not reviewed: no reviewer: its author is outside the org", read({ refusal: "no reviewer: its author is outside the org" })],
    ["awaiting review at 91bf0677", read({ earlier: { head: "68bd2e8daaaa", word: "approved" } })],
    ["re-review asked by reply at 91bf0677", read({ reviewing: true, verdict: "changes requested", rereview: true })],
  ];
  for (const [text, state] of cases) assert.equal(pullReviewText(state), text);
});

test("A11-156: a re-review a reply asked for is worded before the reviewer being live and before the block it answers, and says the claim it took over", () => {
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested", rereview: true })), "re-review asked by reply at 91bf0677");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested", rereview: true, tookOver: "took over the claim of pool-a" })), "re-review asked by reply at 91bf0677 (took over the claim of pool-a)");
  assert.equal(pullReviewText(read({ verdict: "changes requested", rereview: false })), "changes requested at 91bf0677", "a re-review that has ended reads as the block that stands");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "approved" })), "reviewing", "an approval's reviewer still being open reads as it always did");
});

test("A11-172: a pull request whose claim cannot be written reads `cannot claim for review: <reason>`, ahead of a re-review's standing block, and a reviewer started without a claim says so", () => {
  const refused = { reason: FORBIDDEN, started: false };
  assert.equal(pullReviewText(read({ unclaimed: refused, refusal: "no reviewer for x: its claim could not be made" })), `cannot claim for review: ${FORBIDDEN}`);
  assert.equal(pullReviewText(read({ unclaimed: refused, verdict: "changes requested" })), `cannot claim for review: ${FORBIDDEN}`, "a re-review that cannot be claimed is seen under the block it answers");
  const alone = { reason: FORBIDDEN, started: true };
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: true })), `reviewing without a claim: ${FORBIDDEN}`);
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: false, verdict: "approved" })), "approved at 91bf0677", "once its verdict is posted the line is the verdict's");
  assert.equal(pullReviewText(read({ unclaimed: alone, reviewing: true, verdict: "changes requested", rereview: true })), `re-review asked by reply at 91bf0677 (reviewing without a claim: ${FORBIDDEN})`, "a re-review started without a claim says so too");
  assert.equal(pullReviewText(read({ reviewing: true })), "reviewing", "a claim that was written says nothing");
});

test("A11-172: one board warning covers every pull request that cannot be claimed, naming each reason once and counting the pull requests", () => {
  assert.equal(claimWarning([]), null);
  assert.equal(claimWarning([read(), read({ reviewing: true })]), null, "no claim problem, no warning");
  const refused = (reason: string) => read({ unclaimed: { reason, started: false } });
  assert.equal(claimWarning([refused(FORBIDDEN), refused(FORBIDDEN), refused(FORBIDDEN), read()]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (3 pull requests). Run atomaut doctor.`);
  assert.equal(claimWarning([refused(FORBIDDEN)]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (1 pull request). Run atomaut doctor.`);
  assert.equal(claimWarning([refused(FORBIDDEN), refused("gh: HTTP 502")]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN}; gh: HTTP 502 (2 pull requests). Run atomaut doctor.`);
  const alone = read({ reviewing: true, unclaimed: { reason: FORBIDDEN, started: true } });
  assert.equal(claimWarning([alone, alone]), `Reviews start without a claim on GitHub: ${FORBIDDEN} (2 pull requests); no other instance is seen. Run atomaut doctor.`);
  assert.equal(claimWarning([alone, refused(FORBIDDEN)]), `Reviews cannot be claimed on GitHub: ${FORBIDDEN} (1 pull request). Reviews start without a claim on GitHub: ${FORBIDDEN} (1 pull request); no other instance is seen. Run atomaut doctor.`, "still one line when a second instance appears while one reviewer runs without a claim");
});

test("A11-119: a verdict on the current head says so before a verdict on an earlier one, and a reviewer live beats both", () => {
  assert.equal(pullReviewText(read({ verdict: "approved", earlier: { head: "68bd2e8daaaa", word: "changes requested" } })), "approved at 91bf0677");
  assert.equal(pullReviewText(read({ reviewing: true, verdict: "changes requested" })), "reviewing");
});

test("A11-119: a run row names the review state of each open pull request the pool has read, and no other", () => {
  // A review run that ended needs-human keeps its pull requests in `review`, as `pullsOf` reads them for an outcome that is not a result.
  const entry = { outcome: { kind: "needs-human" }, review: [{ url: "https://github.com/a11ign/control/pull/119" }, { url: "https://github.com/a11ign/control/pull/120" }],
    pullStates: { "https://github.com/a11ign/control/pull/120": "merged" } } as unknown as Parameters<typeof reviewLinesOf>[0];
  assert.deepEqual(reviewLinesOf(entry, { "https://github.com/a11ign/control/pull/119": "awaiting review at 91bf0677", "https://github.com/a11ign/control/pull/120": "approved at 1" }),
    ["a11ign/control #119: awaiting review at 91bf0677"], "the merged pull request is not open, and an unread one shows no line");
  assert.deepEqual(reviewLinesOf(entry, {}), [], "nothing is read yet: nothing is shown");
});

test("A11-119: the Pull requests section lists the pull requests the pool has read that no run lists, and none when every one belongs to a run", () => {
  const run = { outcome: { kind: "ready-pr", prs: [{ url: "https://github.com/a11ign/control/pull/119" }] } } as unknown as Parameters<typeof unlistedPulls>[0][number];
  const reviews = { "https://github.com/a11ign/control/pull/119": "reviewing", "https://github.com/a11ign/agent-org/pull/1800": "awaiting review at 91bf0677" };
  assert.deepEqual(unlistedPulls([run], reviews), [{ url: "https://github.com/a11ign/agent-org/pull/1800", label: "a11ign/agent-org #1800", text: "awaiting review at 91bf0677" }]);
  assert.deepEqual(unlistedPulls([run], { "https://github.com/a11ign/control/pull/119": "reviewing" }), [], "hidden when none is unlisted");
});

test("A11-134: a ticket the server says holds an open decision cannot be selected, and an ordinary one can", () => {
  const held = { ...TICKETS[0], needsDecision: { kind: "decision", reason: "held" } };
  assert.equal(selectable(held, []), false);
  assert.equal(selectable(TICKETS[0], []), true);
});

test("a finished run offers Talk to it when it ended with something to say, and not when it concluded, was stopped, completed or canceled", () => {
  const done = (outcome: ViewEntry["outcome"], fields: Partial<ViewEntry> = {}) => runActions({ ticket: { key: "NBF-1" }, phase: "finished", outcome, ...fields });
  assert.ok(done({ kind: "needs-human" }).includes("talk"), "a question is answered in the run's own session");
  assert.ok(done({ kind: "crashed" }).includes("talk"));
  assert.ok(done({ kind: "draft-pr", prs: [] }).includes("talk"), "a draft a person has a problem with");
  for (const concluded of [{ kind: "checked" }, { kind: "done" }, { kind: "stopped" }] as ViewEntry["outcome"][]) {
    assert.equal(done(concluded).includes("talk"), false, `${concluded?.kind}: nothing to talk about`);
  }
  assert.equal(done({ kind: "needs-human" }, { trackerState: "canceled" }).includes("talk"), false, "a canceled ticket is done");
  assert.equal(done({ kind: "needs-human" }, { workspace: "w1", pane: "w1:p1" }).includes("talk"), false, "a parked run's terminal is open already: it is Close, not Talk");
  assert.equal(runActions({ ticket: { key: "NBF-1" }, phase: "running" }).includes("talk"), false, "a live run is answered where it is");
});

test("A11-149: a reviewer that took over an expired claim says so while it works, and says nothing of a head it did not take one on", () => {
  const took = "took over the claim of pool-a, 60 min old with no verdict";
  assert.equal(pullReviewText(read({ reviewing: true, tookOver: took })), `reviewing (${took})`);
  assert.equal(pullReviewText(read({ reviewing: true })), "reviewing");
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
    const dependent = behind183();
    assert.deepEqual(waitsOn(dependent, [dependent, blocker]).map((b) => b.key), ["A11-183"], `${name}: holds although its only pull request merged`);
    assert.deepEqual(heldWords(dependent, blocker), ["blocked", `Waits for A11-183 (${word})`], name);
    assert.deepEqual(stackedOn(dependent, [dependent, blocker]), [], `${name}: a branch whose earlier pull request merged is not stacked on`);
  }
});

test("A11-206: a live run holds a blocker that is marked to wait for its merge, and the card says both", () => {
  const dependent = behind183({ waitMerged: ["A11-183"] });
  const blocker = blockerRun({ phase: "running" });
  assert.equal(waitNote(dependent, [dependent, blocker]), "Waits for A11-183 (running) to merge");
  assert.equal(waitNote(behind183({ waitMerged: ["A11-183"], blockers: [{ ...A183, pulls: { [FLEET_PULL]: "open" } }] }), [blocker]), "Waits for A11-183 (running) to merge", "with its pull request open too");
});

test("HEY-184: a blocker with a live run that has pushed its branch and no pull request is waited for, not stacked on, unless the run is recorded as stacked on it", () => {
  const dependent = behind183({}, { ...A183, pulls: {} });
  assert.deepEqual(stackedOn(dependent, [dependent, blockerRun({ phase: "running" })]), []);
  assert.equal(waitsOn(dependent, [dependent, blockerRun({ phase: "running" })]).length, 1);
  const stacked = behind183({ stackBase: { key: "A11-183", repo: "agent-org", branch: "a11-183-edge-pin", sha: "a".repeat(40) } }, { ...A183, pulls: {} });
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
  const holdingStep = behind183({ blockersDeclared: { [FLEET_PULL]: step } });
  assert.deepEqual(waitsOn(holdingStep, [holdingStep]).map((b) => b.key), ["A11-183"], "no live run, the ticket In Progress, one pull request merged and partial");
  assert.deepEqual(heldWords(holdingStep, blockerRun({ phase: "finished" })), ["blocked", "Waits for A11-183 (step 1 of 2 merged)"]);
  assert.equal(waitNote(behind183({ blockersDeclared: { [FLEET_PULL]: { kind: "partial", remains: "the control pull request" } } }), []), "Waits for A11-183 (its last merged pull request is partial)", "a Partial: line that names no step");
  const withClosing = behind183({ blockersDeclared: { [FLEET_PULL]: step, [CONTROL_PULL]: { kind: "closes" } } }, { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "merged" } });
  assert.deepEqual(waitsOn(withClosing, [withClosing]), [], "a later pull request with the closing keyword merged: released");
  const done = behind183({ blockersDeclared: { [FLEET_PULL]: step } }, { ...A183, state: "completed" });
  assert.deepEqual(waitsOn(done, [done]), [], "the ticket is Done: released");
  const stillOpen = behind183({ blockersDeclared: { [FLEET_PULL]: step } }, { ...A183, branch: undefined, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } });
  assert.deepEqual(waitsOn(stillOpen, [stillOpen]).map((b) => b.key), ["A11-183"], "the next step's pull request is open: still holds, as before");
  const stacked = behind183({ blockersDeclared: { [FLEET_PULL]: step } }, { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } });
  assert.deepEqual(stackedOn(stacked, [stacked]), [], "and with its branch pushed it is still not stacked on: the board starts no new stack (HEY-184)");
  const alreadyStacked = behind183({ blockersDeclared: { [FLEET_PULL]: step }, stackBase: { key: "A11-183", repo: "agent-org", branch: "a11-183-edge-pin", sha: "a".repeat(40) } }, { ...A183, pulls: { [FLEET_PULL]: "merged", [CONTROL_PULL]: "open" } });
  assert.deepEqual(stackedOn(alreadyStacked, [alreadyStacked]).map((base) => base.key), ["A11-183"], "a run recorded as stacked on it keeps its stack");
});

test("A11-206: a blocker's own finished run that declared Partial: and merged holds without any pull request body read, and releases once it closes or its ticket is Done", () => {
  const stalled = blockerRun({ phase: "finished", partial: "step 1 of 2: the control pull request", outcome: { kind: "ready-pr", prs: [{ url: FLEET_PULL }] }, pullStates: { [FLEET_PULL]: "merged" } });
  const unread = behind183({ blockersDeclared: undefined });
  assert.equal(runStatus(stalled), "needs-you", "the board shows that run as Needs you");
  assert.deepEqual(heldWords(unread, stalled), ["blocked", "Waits for A11-183 (step 1 of 2 merged)"], "before the sweep read a body");
  const read = behind183();
  assert.equal(waitsOn(read, [read, stalled]).length, 1, "and when the body read says nothing that overrules it");
  const closed = withoutKeys(stalled, "partial");
  assert.deepEqual(waitsOn(read, [read, closed]), [], "the run's own `Closes` merged: released");
  const completed = behind183({}, { ...A183, state: "completed" });
  assert.deepEqual(waitsOn(completed, [completed, stalled]), [], "Done");
});
