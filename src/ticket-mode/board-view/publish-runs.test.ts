import assert from "node:assert/strict";
import { test } from "node:test";

import { isPublishable } from "./pull-status-and-notes/publish-offers.ts";
import { isBeingPublished, publishLabel, publishNote } from "./pull-status-and-notes/publish-state.ts";
import type { ViewPublish } from "./pull-status-and-notes/publish-state.types.ts";
import { doesResumeOnConflict, isWatched } from "./pull-status-and-notes/pull-watch.ts";
import { runActions } from "./pull-status-and-notes/run-actions.ts";
import { runsShown, shownStatus, statusCounts } from "./pull-status-and-notes/shown-status.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { publishTerminalLink } from "./pull-status-and-notes/terminal-links.ts";
import { shipped } from "./view-entries-fixture.ts";
import { type ViewEntry } from "./view-types-and-filters.ts";

test("a reviewed run is Published once a publish run posted it, and still Completed once its pull requests merge", () => {
  assert.equal(runStatus(shipped()), "ready-to-merge");
  assert.equal(runStatus(shipped({ published: { link: "https://slack/1" } })), "published");
  assert.equal(runStatus(shipped({ published: { link: null }, pullStates: { "https://github.com/x/a/pull/1": "merged" } })), "completed");
  assert.equal(runStatus(shipped({ handedBack: "keeps getting feedback" })), "needs-you", "the board stopped answering feedback on its own");
  assert.deepEqual(runActions(shipped()), ["respond", "talk", "dismiss"], "ready pull requests are answered, not approved again");
  assert.deepEqual(runActions(shipped({ published: { link: null } })), ["respond", "talk", "dismiss"]);
  assert.deepEqual(runActions(shipped({ handedBack: "keeps getting feedback" })), ["respond", "talk", "dismiss"], "a person's Respond to review lets the board carry on");
  assert.deepEqual(runActions(shipped({ outcome: { kind: "draft-pr", prs: [] } })), ["approve", "talk", "dismiss"], "Approve is for drafts");
});

test("only a run Ready to merge can be ticked for Publish: not one published, parked, awaiting review, or held by the publish run under way", () => {
  assert.equal(isPublishable(shipped()), true);
  assert.equal(isPublishable(shipped({ published: { link: null } })), false, "no double posting");
  assert.equal(isPublishable(shipped({ outcome: { kind: "draft-pr", prs: [] } })), false, "nothing reaches Slack before a person approved it");
  assert.equal(isPublishable(shipped({ workspace: "w1" })), false, "parked");
  assert.equal(isPublishable(shipped(), { keys: ["NBF-1"], phase: "running" }), false);
  assert.equal(isPublishable(shipped(), { keys: ["NBF-1"], phase: "finished", failure: "x" }), true, "a failed publish leaves it Ready to merge");
  assert.equal(publishLabel(2), "Publish selected (2)");
});

const publishRun = (fields: Partial<ViewPublish> = {}): ViewPublish => ({ keys: ["NBF-1"], phase: "running", ...fields });

test("the publish run still to finish is posting only the runs it names", () => {
  for (const phase of ["queued", "starting", "running"]) assert.equal(isBeingPublished(shipped(), publishRun({ phase })), true, phase);
  assert.equal(isBeingPublished(shipped(), publishRun({ phase: "finished" })), false, "a finished publish run posts nothing");
  assert.equal(isBeingPublished(shipped({ ticket: { key: "NBF-2" } }), publishRun()), false, "a run it does not name");
  assert.equal(isBeingPublished(shipped(), undefined), false, "no publish run");
});

test("a run Ready to merge is shown as Publishing while the publish run posts it, and is Ready to merge, Published or Completed by what happens next", () => {
  assert.equal(shownStatus(shipped(), publishRun({ phase: "queued" })), "publishing", "from the press, before it starts");
  assert.equal(shownStatus(shipped(), publishRun({ phase: "starting" })), "publishing");
  assert.equal(shownStatus(shipped(), publishRun()), "publishing");
  assert.equal(shownStatus(shipped(), publishRun({ keys: ["NBF-2"] })), "ready-to-merge", "a run it does not post is as it was");
  assert.equal(shownStatus(shipped(), undefined), "ready-to-merge");
  assert.equal(shownStatus(shipped(), publishRun({ phase: "finished", failure: "no channel" })), "ready-to-merge", "a failed publish run leaves it Ready to merge");
  const done = shipped({ published: { link: "https://slack/1" } });
  assert.equal(shownStatus(done, publishRun({ phase: "finished" })), "published", "a publish run that posted it");
  assert.equal(shownStatus(done, publishRun()), "published", "a run already Published is never Publishing");
  const merged = shipped({ pullStates: { "https://github.com/x/a/pull/1": "merged" } });
  assert.equal(shownStatus(merged, publishRun()), "completed", "its pull requests merging settles it, whatever the publish run is doing");
  assert.equal(shownStatus(shipped({ handedBack: "keeps getting feedback" }), publishRun()), "needs-you", "a run handed to a person is theirs");
  assert.equal(shownStatus(shipped({ trackerState: "completed" }), publishRun()), "completed", "the tracker's word wins");
});

test("only a run Ready to merge is shown as Publishing: a draft, a live run and a failed one keep their own status", () => {
  const publish = publishRun();
  assert.equal(shownStatus(shipped({ outcome: { kind: "draft-pr", prs: [] } }), publish), "awaiting-review");
  assert.equal(shownStatus(shipped({ phase: "running", review: [{ url: "https://github.com/x/a/pull/1" }] }), publish), "reviewing", "a review round on a run being published");
  assert.equal(shownStatus(shipped({ phase: "queued" }), publish), "queued");
  assert.equal(shownStatus(shipped({ outcome: { kind: "crashed" } }), publish), "failed");
});

test("the run's own status is Ready to merge while it is Publishing: the pool and what a run offers go by it", () => {
  assert.equal(runStatus(shipped()), "ready-to-merge");
  assert.deepEqual(runActions(shipped()), ["respond", "talk", "dismiss"]);
  assert.equal(isWatched(shipped()), true, "the board still watches its pull requests");
});

test("Publishing is counted and filtered like every status, and a run keeps its own status without the publish run", () => {
  const second = shipped({ ticket: { key: "NBF-2" } });
  const third = shipped({ ticket: { key: "NBF-3" } });
  const publish = publishRun({ keys: ["NBF-1", "NBF-2"] });
  const counts = statusCounts([shipped(), second, third], publish);
  assert.deepEqual([counts.get("publishing"), counts.get("ready-to-merge")], [2, 1]);
  assert.deepEqual(runsShown([shipped(), second, third], "publishing", publish).map((shown) => shown.ticket.key), ["NBF-1", "NBF-2"]);
  assert.deepEqual(runsShown([shipped(), second, third], "ready-to-merge", publish).map((shown) => shown.ticket.key), ["NBF-3"]);
  assert.deepEqual([statusCounts([shipped()]).get("publishing"), statusCounts([shipped()]).get("ready-to-merge")], [0, 1]);
  assert.deepEqual(runsShown([shipped()], "publishing").map((shown) => shown.ticket.key), []);
});

test("every run the publish run posts links its terminal, in the machine's template, filled with the publish run's workspace and pane", () => {
  const template = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal&key={key}";
  const publish = publishRun({ workspace: "w9", pane: "w9:p1" });
  assert.equal(publishTerminalLink(template, shipped(), publish), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&key=NBF-1");
  assert.equal(publishTerminalLink(template, shipped({ ticket: { key: "NBF-2" } }), { ...publish, keys: ["NBF-1", "NBF-2"] }), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&key=NBF-2", "each run's own key");
  assert.equal(publishTerminalLink(template, shipped({ ticket: { key: "NBF-2" } }), publish), null, "a run it does not post");
  assert.equal(publishTerminalLink(template, shipped({ published: { link: null } }), publish), null, "a run that does not show Publishing");
  assert.equal(publishTerminalLink(template, shipped({ phase: "running", review: [{ url: "https://github.com/x/a/pull/1" }] }), publish), null, "a review round has its own terminal");
  assert.equal(publishTerminalLink(template, shipped(), { ...publish, phase: "finished" }), null, "a publish run that ended");
  assert.equal(publishTerminalLink(template, shipped(), undefined), null, "no publish run");
  assert.equal(publishTerminalLink(null, shipped(), publish), null, "the machine serves no terminal");
  assert.equal(publishTerminalLink(template, shipped(), publishRun({ phase: "queued" })), null, "no pane until it starts");
  assert.equal(publishTerminalLink(template, shipped(), publishRun({ workspace: "w9" })), null, "a workspace without a pane");
});

test("A11-89: a run whose pull request conflicts is resumed when it is watched or parked on anything but a result, concluded or stopped run, with a pull request open", () => {
  const open = { url: "https://github.com/x/a/pull/1" };
  const parked = (outcome: Record<string, unknown>, fields: Partial<ViewEntry> = {}) => shipped({ outcome, review: [open], workspace: "w1", ...fields } as Partial<ViewEntry>);
  for (const outcome of [{ kind: "needs-human" }, { kind: "wrong-repo", where: "netbox" }, { kind: "no-outcome" }, { kind: "crashed" }]) {
    assert.equal(doesResumeOnConflict(parked(outcome)), true, `a parked ${outcome.kind} run`);
  }
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { workspace: undefined })), true, "a run that ended with its workspace closed");
  assert.equal(doesResumeOnConflict(shipped()), true, "a watched run");
  assert.equal(doesResumeOnConflict(parked({ kind: "stopped" })), false, "stopped is a person's act");
  assert.equal(doesResumeOnConflict(parked({ kind: "checked", reason: "nothing to do" })), false, "concluded");
  assert.equal(doesResumeOnConflict(parked({ kind: "planned" })), false, "a plan is concluded");
  assert.equal(doesResumeOnConflict(parked({ kind: "draft-pr", prs: [open] })), false, "a draft awaits a person's Approve");
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { trackerState: "completed" })), false, "the tracker completed the ticket");
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { trackerState: "canceled" })), false, "the tracker canceled the ticket");
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { pullStates: { [open.url]: "merged" } })), false, "its pull request merged");
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { pullStates: { [open.url]: "closed" } })), false, "its pull request closed");
  assert.equal(doesResumeOnConflict(parked({ kind: "needs-human", reason: "x" }, { review: [] })), false, "no pull request is open");
  assert.equal(doesResumeOnConflict({ ticket: { key: "NBF-1" }, phase: "running", review: [open] } as ViewEntry), false, "a live run is not finished");
});

test("the Board says a publish run is under way, or why it failed, and nothing once it published", () => {
  assert.equal(publishNote(undefined), null);
  assert.equal(publishNote({ keys: ["A", "B"], phase: "running" }), "Publishing 2 runs");
  assert.equal(publishNote({ keys: ["A"], phase: "finished", failure: "no channel" }), "Publishing 1 run failed: no channel");
  assert.equal(publishNote({ keys: ["A"], phase: "finished" }), null);
});

test("the board watches a run Ready to merge or Published with a pull request open, and no other", () => {
  assert.equal(isWatched(shipped()), true);
  assert.equal(isWatched(shipped({ published: { link: null } })), true);
  assert.equal(isWatched(shipped({ pullStates: { "https://github.com/x/a/pull/1": "closed" } })), false, "closed or merged pull requests are never watched");
  assert.equal(isWatched(shipped({ outcome: { kind: "draft-pr", prs: [{ url: "https://github.com/x/a/pull/1" }] } })), false, "awaiting a person's review");
  assert.equal(isWatched(shipped({ workspace: "w1" })), false, "parked");
  assert.equal(isWatched(shipped({ handedBack: "x" })), false, "handed to a person");
  assert.equal(isWatched(shipped({ outcome: { kind: "reviewed", prs: [] } })), false, "a run with no pull request has nothing to watch");
});
