import assert from "node:assert/strict";
import { test } from "node:test";

import { CHANGESET_SCAFFOLD, SCAFFOLD_DIRS } from "../../host/scaffold-directories.ts";
import { REGION_EXEMPT } from "../../pulls/pr-open-region.ts";
import { ACCEPTANCE_DIR } from "../../specs/acceptance-file.ts";
import { cutListNote, overlapWait } from "./overlap-hold.ts";
import { footprintOf } from "./overlap-hold/claims.ts";
import { doesPathsOverlap } from "./overlap-hold/path-overlap.ts";
import { retargetNote } from "./pull-status-and-notes/run-notes.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "./pull-status-and-notes/waits-text.ts";
import { holderOf, pulled, waitingOn } from "./view-entries-fixture.ts";
import { type ViewEntry } from "./view-types-and-filters.ts";

/** A second file the two share, since a run that shares one file with pull requests in review starts beside them (HEY-297). */
const SECOND = "agent-org:src/second.ts";

/** A finished run holding `path` while its pull request `url` is open (its files `pullFiles`), and a queued run waiting on `path`. */
const holdAndWait = (url: string, path: string, pullFiles: string[]) => ({
  hold: holderOf("APP-1", { phase: "finished", paths: [path, SECOND], outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: pullFiles } }),
  wait: waitingOn([path, SECOND]),
});

test("A11-82: paths overlap only in one repository: equal, or a directory that holds the other; sibling directories and other repositories do not", () => {
  assert.equal(doesPathsOverlap("agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/ticket-mode/pool/pool.ts"), true);
  const cases: [string, string, boolean, string?][] = [
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-mode/pool/pool.ts", true, "a directory holds its file"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/", true, "the directory holds the file on either side"],
    ["agent-org:src/", "agent-org:src/ticket-mode/", true, "one directory inside another"],
    ["agent-org:src/ticket-mode/", "agent-org:src/ticket-port/", false, "sibling directories"],
    ["agent-org:src/ticket-mode/pool", "agent-org:src/ticket-mode/pool/pool.ts", false, "a name is not a prefix of another"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "agent-org:src/ticket-mode/pool/pool.ts/", false, "a file is not a directory"],
    ["agent-org:src/a.ts", "nbl-ui-netbox:src/a.ts", false, "different repositories never overlap"],
    ["agent-org:src/ticket-mode/pool/pool.ts", "nbl-ui-netbox:src/ticket-mode/pool/pool.ts", false, "and only that repository"],
  ];
  for (const [a, b, overlap, why] of cases) assert.equal(doesPathsOverlap(a, b), overlap, why);
});

test("A11-117: a pull request whose file list was cut short holds only the files listed, so a run that touches none of them is not held", () => {
  const url = "https://github.com/a11ign/agent-org/pull/3";
  const cut = holderOf("APP-1", { phase: "finished", outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: ["src/a.ts", ""] } });
  assert.deepEqual(footprintOf(cut), ["agent-org:src/a.ts"], "the empty name is no file");
  const waiting = waitingOn(["agent-org:src/unrelated.ts"]);
  assert.equal(overlapWait(waiting, [cut, waiting]), null, "a path it was not listed in is not held: the files past the list are unknown, not untouched");
  assert.equal(cutListNote(waiting, [cut, waiting]), "APP-1 #3 lists only part of its changed files, so a clash in the rest shows only as a conflict on the pull request.");
  const overlapping = waitingOn(["agent-org:src/a.ts"]);
  assert.deepEqual(overlapWait(overlapping, [cut, overlapping]), { key: "APP-1", pull: "3", path: "src/a.ts", overlaps: [{ path: "src/a.ts", folderOf: null, folder: null }] }, "a file it lists still holds the run");
  assert.equal(cutListNote(overlapping, [cut, overlapping]), cutListNote(waiting, [cut, waiting]), "the note is the same whatever the path");
  assert.equal(overlapWait(waitingOn(["nbl-ui-netbox:src/unrelated.ts"]), [cut]), null, "another repository is not");
  assert.equal(cutListNote(waitingOn(["nbl-ui-netbox:src/unrelated.ts"]), [cut]), null, "and its cut list is no note for that repository");
  assert.equal(cutListNote(waitingOn([]), [cut]), null, "a run with no paths declared has no note");
  assert.equal(cutListNote(waitingOn(["agent-org:.acceptance/admin~a11-2.md"]), [cut]), null, "a run whose paths are only scaffolding contests nothing, so it has no note");
  assert.equal(doesPathsOverlap("agent-org:", "agent-org:src/a.ts"), false, "an empty name is no path, so it overlaps nothing");
});

test("A11-117: a run's footprint and its hold leave out the scaffolding of .acceptance/ and .changeset/, in the plan and in its pull requests, and keep the source", () => {
  const url = "https://github.com/a11ign/agent-org/pull/4";
  const run = holderOf("APP-1", {
    phase: "finished",
    paths: ["agent-org:.acceptance/", "agent-org:.acceptance/admin~a11-1.md", "agent-org:.changeset/", "agent-org:.changeset/brave-fox.md", "agent-org:src/a.ts", "agent-org:site/.acceptance/x.ts"],
    outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [".acceptance/admin~a11-1.md", ".changeset/brave-fox.md", "src/b.ts"] },
  });
  assert.deepEqual(footprintOf(run), ["agent-org:src/a.ts", "agent-org:site/.acceptance/x.ts", "agent-org:src/b.ts"], "only the scaffolding at the root is left out");
  const scaffoldOnly = waitingOn([".acceptance/", ".changeset/", ".acceptance/admin~a11-2.md", ".changeset/calm-owl.md"].map((path) => `agent-org:${path}`));
  assert.equal(overlapWait(scaffoldOnly, [run, scaffoldOnly]), null, "a run whose paths are only scaffolding is not held, though the other run holds the same directories");
  assert.equal(overlapWait(waitingOn(["agent-org:.acceptance/admin~a11-1.md"]), [run]), null, "a ticket's own file is not held, though the other run listed it");
  assert.equal(overlapWait(waitingOn(["agent-org:src/b.ts", "agent-org:src/a.ts"]), [run])?.path, "src/b.ts", "a source file a pull request changes holds the run that touches it");
});

test("A11-117: the board and the Region read one list of scaffolding directories, and the Region still exempts each of them", () => {
  assert.deepEqual(SCAFFOLD_DIRS, [ACCEPTANCE_DIR, CHANGESET_SCAFFOLD], "the acceptance directory is the one the acceptance file lives in");
  assert.deepEqual(SCAFFOLD_DIRS.map((directory) => REGION_EXEMPT.some(({ entry }) => entry === directory)), [true, true], "dropping either from REGION_EXEMPT fails here");
});

test("A11-117: a shared file a run lists still holds the run beside it, and the note names that file", () => {
  const url = "https://github.com/a11ign/agent-org/pull/7";
  const live = holderOf("APP-1", { phase: "finished", paths: ["agent-org:eslint.config.ts", SECOND], outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [] } });
  const waiting = waitingOn(["agent-org:eslint.config.ts", SECOND]);
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1 #7: both touch eslint.config.ts, src/second.ts; still held: its pull request is not merged");
  assert.equal(runStatus(waiting, [live, waiting]), "blocked");
});

test("A11-117: two tickets that each list .acceptance/, .changeset/ and eslint.config.ts are held only by the shared file, and the note names it", () => {
  const url = "https://github.com/a11ign/agent-org/pull/7";
  const paths = ["agent-org:.acceptance/", "agent-org:.changeset/", "agent-org:eslint.config.ts", SECOND];
  const live = holderOf("APP-1", { phase: "finished", paths, outcome: { kind: "draft-pr", prs: [pulled(url)] }, pullFiles: { [url]: [] } });
  const waiting = waitingOn(paths);
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1 #7: both touch eslint.config.ts, src/second.ts; still held: its pull request is not merged", "named as the shared files, never the directory");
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
  const waiting = waitingOn(["agent-org:src/ticket-mode/pool/pool.ts"]);
  assert.deepEqual(overlapWait(waiting, [live, waiting]), { key: "APP-1", pull: null, path: "src/ticket-mode/pool/pool.ts", overlaps: [{ path: "src/ticket-mode/pool/pool.ts", folderOf: "APP-1", folder: "src/ticket-mode/" }] });
  assert.equal(runStatus(waiting, [live, waiting]), "blocked");
  assert.equal(waitNote(waiting, [live, waiting]), "Waits on APP-1: both touch src/ticket-mode/pool/pool.ts; a folder claim, not a shared file: narrow APP-1's `src/ticket-mode/` in its plan; still held: it is at work");
  assert.equal(overlapWait(waiting, [waiting]), null, "a queued run holds nothing");
  assert.equal(runStatus(waiting, [waiting]), "queued");
  const other = waitingOn(["agent-org:src/ticket-port/a.ts"]);
  assert.equal(overlapWait(other, [live, other]), null, "a path it does not share does not wait");
});

test("A11-82: a finished run holds its footprint while its pull request is open, with the number the reason names, and frees it once the pull request merges", () => {
  const url = "https://github.com/a11ign/agent-org/pull/1736";
  const { hold: draft, wait: waiting } = holdAndWait(url, "agent-org:src/ticket-mode/pool/pool.ts", []);
  assert.equal(waitNote(waiting, [draft, waiting]), "Waits on APP-1 #1736: both touch src/ticket-mode/pool/pool.ts, src/second.ts; still held: its pull request is not merged");
  const merged = { ...draft, pullStates: { [url]: "merged" as const } };
  assert.equal(overlapWait(waiting, [merged, waiting]), null);
  assert.equal(overlapWait(waiting, [{ ...draft, pullStates: { [url]: "closed" as const } }, waiting]), null, "closed unmerged frees it too");
  const feedbackOnly = holderOf("APP-3", { phase: "finished", paths: [], outcome: { kind: "checked" }, pullFiles: { [url]: ["src/ticket-mode/pool/pool.ts"] } });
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
  const reviewing = waitingOn(shared, { review: [pulled("https://github.com/a11ign/agent-org/pull/1")] });
  assert.equal(overlapWait(reviewing, [live]), null, "a review round is never held");
  assert.equal(overlapWait(waitingOn(shared, { plan: { model: "opus", effort: "max" } }), [live]), null, "a planning run is never held");
  const planless = waitingOn(undefined as unknown as string[]);
  assert.equal(overlapWait(planless, [live]), null, "a run whose plan is not read yet is not held by a path");
  assert.equal(overlapWait(waitingOn([]), [live]), null, "a run whose plan declares no paths is not held by one");
  assert.equal(overlapWait(waitingOn(shared), [holderOf("APP-1", { phase: "queued", paths: shared })]), null, "a queued run holds nothing");
});

test("A11-106: a finished run shows what its stacked pull requests need said of their bases, and no other run does", () => {
  const note = "Needs retarget: https://github.com/a11ign/agent-org/pull/1749 still targets nbf-1-fit, whose branch is gone: retarget it by hand";
  const finished = { ticket: { key: "NBF-2" }, phase: "finished", retargets: { "https://github.com/a11ign/agent-org/pull/1749": note } } as ViewEntry;
  assert.equal(retargetNote(finished), note);
  assert.equal(retargetNote({ ...finished, phase: "running" } as ViewEntry), null, "a running run says nothing of its bases");
  assert.equal(retargetNote({ ticket: { key: "NBF-3" }, phase: "finished" } as ViewEntry), null, "a run with no note says nothing");
  assert.equal(runStatus(finished), runStatus({ ticket: { key: "NBF-2" }, phase: "finished" } as ViewEntry), "the run's status does not change for the note");
});
