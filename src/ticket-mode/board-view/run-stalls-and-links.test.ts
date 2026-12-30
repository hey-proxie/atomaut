import assert from "node:assert/strict";
import { test } from "node:test";

import * as boardView from "../queue-view/board-view.ts";
import { apiBase, chosenConnection, connectionLabel, safeHref, terminalOpenHref } from "../queue-view/board-view.ts";
import type { ViewPublish } from "./pull-status-and-notes/publish-state.types.ts";
import { isWatched } from "./pull-status-and-notes/pull-watch.ts";
import { hasEdit, runActions } from "./pull-status-and-notes/run-actions.ts";
import { workingNote } from "./pull-status-and-notes/run-notes.ts";
import { runsShown, statusCounts } from "./pull-status-and-notes/shown-status.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "./run-reason.ts";
import { clockOf } from "./run-view/update-banner.ts";
import { run, shipped } from "./view-entries-fixture.ts";
import { CONCLUDED, HANDED_BACK, RUN_STATUSES, type ViewEntry } from "./view-types-and-filters.ts";
import { isParked } from "./waits/crashed-blockers.ts";
import { BACKGROUND_WAIT_MS } from "./waits/wait-deadline.ts";

const workingRun = (working: NonNullable<ViewEntry["working"]>): ViewEntry => ({ ticket: { key: "NBF-1" }, phase: "running", workspace: "w1", working });

test("the connection shown is the one remembered while it is listed, this machine's otherwise, then the first, and every call goes under its prefix", () => {
  const connections = [{ name: "lab", kind: "https" as const }, { name: "work", kind: "local" as const }, { name: "personal", kind: "ssh" as const }];
  assert.deepEqual(chosenConnection(connections, "personal"), { name: "personal", kind: "ssh" });
  assert.deepEqual(chosenConnection(connections, "gone"), { name: "work", kind: "local" });
  assert.deepEqual(chosenConnection(connections, null), { name: "work", kind: "local" });
  assert.deepEqual(chosenConnection(connections.filter((c) => c.kind !== "local"), null), { name: "lab", kind: "https" }, "a machine with no instance of its own shows the first");
  assert.equal(chosenConnection([], null), null);
  assert.equal(apiBase(null), "");
  assert.equal(apiBase({ name: "work", kind: "local" }), "/c/work");
  assert.equal(apiBase({ name: "personal", kind: "ssh" }), "/c/personal");
  assert.equal(connectionLabel({ name: "work", kind: "local" }), "work (this machine)");
  assert.equal(connectionLabel({ name: "lab", kind: "https" }), "lab");
});

test("a link is kept only when it is an http or https address, so one a remote board sends can never run script in the page", () => {
  assert.equal(safeHref("https://linear.app/x/issue/NBF-1"), "https://linear.app/x/issue/NBF-1");
  assert.equal(safeHref("HTTP://127.0.0.1:7318/"), "HTTP://127.0.0.1:7318/");
  for (const bad of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,x", "//evil.example", null, undefined, 7]) assert.equal(safeHref(bad), "", String(bad));
});

test("a ready pull request run is awaiting review with no Approve, watched while its pull requests are open; a draft run keeps its Approve", () => {
  const pr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };
  const ready = run({ outcome: { kind: "ready-pr", prs: [pr] } });
  assert.equal(runStatus(ready), "awaiting-review");
  assert.deepEqual(runActions(ready), ["respond", "talk", "dismiss"], "no Approve: the reviewer is the review; Respond answers its pull request's feedback (A11-154)");
  assert.equal(isWatched(ready), true, "its feedback is watched");
  assert.equal(isWatched(run({ outcome: { kind: "ready-pr", prs: [pr] }, pullStates: { [pr.url]: "closed" } })), false, "a closed one is not watched");
  const draft = run({ outcome: { kind: "draft-pr", prs: [pr] } });
  assert.deepEqual(runActions(draft), ["approve", "talk", "dismiss"], "POSITIVE CONTROL: a draft run is still approved");
  assert.equal(isWatched(draft), false);
});

test("a checked run is Checked, never Needs you: it finished with its reason, offers no Retry, and can be dismissed", () => {
  const checked = run({ outcome: { kind: "checked", reason: "the toast already shows on refresh" } as ViewEntry["outcome"] });
  assert.equal(runStatus(checked), "checked");
  assert.equal(HANDED_BACK.has("checked"), false, "nothing is asked of a person, so the pool does not park it");
  assert.deepEqual([...CONCLUDED], ["checked", "done", "planned"]);
  assert.equal(statusCounts([checked]).get("needs-you"), 0, "it is not counted in Needs you");
  assert.deepEqual(runsShown([checked], "checked").map((shown) => shown.ticket.key), ["NBF-1"]);
  assert.deepEqual(runActions(checked), ["dismiss"], "a second worker would check the same thing again, so it is not retried");
  assert.equal(runStatus({ ...checked, trackerState: "completed" }), "completed", "the tracker's word still wins");
  assert.equal(RUN_STATUSES.find(({ status }) => status === "checked")?.label, "Checked");
});

test("A11-91: a done run is Completed, never Needs you, offers no Retry, and the tracker's cancel still wins", () => {
  const done = run({ outcome: { kind: "done", reason: "every Done-when holds", evidence: ["npm test: 12 pass"] } as ViewEntry["outcome"] });
  assert.equal(runStatus(done), "completed");
  assert.equal(statusCounts([done]).get("needs-you"), 0, "it is not counted in Needs you");
  assert.deepEqual(runsShown([done], "completed").map((shown) => shown.ticket.key), ["NBF-1"]);
  assert.deepEqual(runActions(done), ["dismiss"], "the ticket is complete, so no worker is queued again");
  assert.equal(HANDED_BACK.has("done"), false, "nothing is asked of a person, so the pool does not park it");
  assert.equal(runStatus({ ...done, trackerState: "canceled" }), "cancelled", "a ticket the tracker canceled is cancelled, whatever the run ended in");
});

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
  const waiting = workingRun({ reason: "two shells run", at: 1000, waiting: true, waitingOn: "the fleet captures on three boxes" });
  const until = `, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`;
  assert.deepEqual(workingNote(waiting, 1000 + 54 * 60_000), { text: `Waiting on background work for 54 min: the fleet captures on three boxes${until}`, stalled: false, waiting: true });
  assert.equal(workingNote(waiting, 1000 + 88 * 60_000)?.text, `Waiting on background work for 1 h 28 min: the fleet captures on three boxes${until}`, "worded like the board's other durations");
  assert.equal(workingNote(waiting)?.text, `Waiting on background work: the fleet captures on three boxes${until}`, "without a time there is no duration");
  assert.equal(workingNote(workingRun({ reason: "two shells run", at: 1000, waiting: true }), 1000 + 5 * 60_000)?.text, `Waiting on background work for 5 min: two shells run${until}`, "with no job named it quotes the reason");
  assert.equal(runStatus(waiting), "waiting", "the run is Waiting, not In progress (A11-272)");
  const stalled = workingRun({ reason: "two shells run", at: 1000, stalled: true, stallReason: "waited past 2026-10-24T23:00:00.000Z on the fleet captures on three boxes" });
  assert.deepEqual(workingNote(stalled, 1e9), { text: "Stalled: waited past 2026-10-24T23:00:00.000Z on the fleet captures on three boxes since it said: two shells run", stalled: true, waiting: false });
  assert.equal(reasonOf(waiting, 1000 + 54 * 60_000).line, `Waiting on background work for 54 min: the fleet captures on three boxes${until}`, "the card's reason line carries it");
});

test("A11-245: a run that declared a wait reads exactly what the board last read of it, not Stalled, whatever the time; a stalled one names what it waited on", () => {
  const text = "Waiting on fleet job fj-1 (4 of 6 pages, about 20 min)";
  const waiting = workingRun({ reason: "the capture runs on the fleet", at: 1000, waiting: true, waitText: text });
  const shown = `${text}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`;
  assert.deepEqual(workingNote(waiting), { text: shown, stalled: false, waiting: true });
  assert.deepEqual(workingNote(waiting, 1000 + 5 * 60 * 60_000), { text: shown, stalled: false, waiting: true }, "the stored text is the card's: no duration is added from a clock, and the deadline is the one it was due at");
  assert.equal(reasonOf(waiting, 1000 + 54 * 60_000).line, shown, "the card's reason line carries it");
  assert.equal(runStatus(waiting), "waiting", "the run is Waiting, not In progress (A11-272)");
  const several = "Waiting on fleet job fj-1 (done); CI run a11ign/x#9 (running, 3 of 5 jobs)";
  assert.equal(workingNote(workingRun({ reason: "r", at: 1000, waiting: true, waitText: several }))?.text, `${several}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`, "several items are one line");
  const unreadable = "Waiting on fleet job fj-1 (could not read it: ssh: connection refused)";
  assert.equal(workingNote(workingRun({ reason: "r", at: 1000, waiting: true, waitText: unreadable }))?.text, `${unreadable}, until ${clockOf(1000 + BACKGROUND_WAIT_MS)}`, "an unreadable item says so");
  const stalled = workingRun({ reason: "the capture runs", at: 1000, stalled: true, waitText: text, stallReason: "waited past 2026-10-25T12:00:00.000Z on fleet job fj-1" });
  assert.deepEqual(workingNote(stalled), { text: "Stalled: waited past 2026-10-25T12:00:00.000Z on fleet job fj-1 since it said: the capture runs", stalled: true, waiting: false });
  assert.deepEqual(workingNote(workingRun({ reason: "woken, nothing newer yet", at: 1000, waitText: text })), { text: "woken, nothing newer yet", stalled: false, waiting: false }, "a note that is not waiting reads as its reason, whatever text it holds");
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
    { ...ticketOf("A-1"), parent: null, project: "Visual", labels: [{ name: "Keep honest", group: "Goal" }, { name: "Bucket: Board", group: "Bucket" }] },
    { ...ticketOf("A-2"), parent: null, project: "Board", labels: [{ name: "Keep honest", group: "Goal" }, { name: "Speed", group: "Goal" }] },
    { ...ticketOf("A-3"), parent: null, project: null },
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

/**
 * A listed ticket with only the fields the Pick view reads, for the goal and project lists.
 * @param key the ticket's key, which is its title too
 */
function ticketOf(key: string) {
  return { key, title: key, status: "Backlog", statusOrder: 0, priority: 0, project: null };
}
