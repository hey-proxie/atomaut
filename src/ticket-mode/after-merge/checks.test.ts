import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClosedHow } from "./checks.types.ts";
import { ageOf, claimPost, CLOSED_KEPT_MS, closeCheck, closeComment, decideFollowUp, emptyChecks, EVIDENCE_CHARS, followUpText, isOrgCheck, isUnmigrated, listedIds, markUnpostable, orgCounts, ORG_STALE_MS, pruneChecks, recordsOfListed, releasePost, seedChecks, staleOrgChecks, ticketsToSeed, UNPLANNED_RUNNER, type CheckRecord, type ChecksFile } from "./checks.ts";

const DAY = 24 * 60 * 60 * 1000;
const run = (key: string, lines: readonly string[], finishedAt?: number) => ({
  ticket: { key, url: `https://linear.app/a11ign/issue/${key}` }, ...(finishedAt === undefined ? {} : { finishedAt }), afterMerge: lines.map((line) => ({ line, owner: null })),
});

/**
 * The file once `id` is closed, which must succeed.
 * @param file the checks file the check is in
 * @param id the check's id
 * @param how how the check closed, and when
 * @param how.result how the check closed, passed by default
 * @param how.at when it closed, in milliseconds
 */
function closed(file: ChecksFile, id: string, how: ClosedHow = {}): ChecksFile {
  const { result = "passed", at = 5_000 } = how;
  const answer = closeCheck(file, id, { request: { result, evidence: "the board showed it", by: "person" }, now: at });
  assert.ok(answer.ok, `${id} closes`);
  return answer.file;
}

test("A11-302: a line no plan names a runner for is an agent's, whoever the line names, and never the person's session", () => {
  assert.equal(UNPLANNED_RUNNER, "agent");
  const lines = ["Chairman session: the next major arrives as a ticket.", "On the agents host: the log shows it.", "The chairman chooses the name.", "The release manager signs it off.", "a line with no owner"];
  const seeded = seedChecks(emptyChecks(), [run("A11-302", lines, 1_000)], { now: 9_000 });
  assert.deepEqual(Object.values(seeded.checks).map((one) => one.runner), ["agent", "agent", "agent", "agent", "agent"], "no seeded check names the session as its runner");
});

test("A11-277: a run's listed lines are copied once, each with its owner read again from the line and its run's finish as when it was listed", () => {
  const runs = [run("A11-178", ["Chairman session: the next partial step goes back to In Progress.", "a line with no owner"], 1_000), run("A11-233", ["The chairman chooses the name."])];
  const seeded = seedChecks(emptyChecks(), runs, { now: 9_000 });
  assert.deepEqual(Object.keys(seeded.checks), ["A11-178#1", "A11-178#2", "A11-233#1"]);
  assert.deepEqual(seeded.checks["A11-178#1"], {
    id: "A11-178#1", key: "A11-178", url: "https://linear.app/a11ign/issue/A11-178", line: "Chairman session: the next partial step goes back to In Progress.", owner: "Chairman session", runner: "agent",
    listedAt: 1_000, state: "open",
  }, "the owner the run recorded (null, from the old reader) is read again");
  assert.equal(seeded.checks["A11-233#1"].listedAt, 9_000, "a run with no finish is listed at the sweep");
  assert.equal(seeded.checks["A11-233#1"].runner, "agent", "a person's check needs an escalation item, which only a plan names");
  assert.equal(seeded.checks["A11-178#2"].owner, null);
  assert.equal(seedChecks(seeded, runs, { now: 10_000 }), seeded, "seeding again changes nothing");
  const passed = closed(seeded, "A11-178#1");
  assert.equal(seedChecks(passed, runs, { now: 10_000 }).checks["A11-178#1"].state, "passed", "a closed check is never copied again");
});

test("A11-277: a person closes a check with one line of evidence, and a second close is refused, naming how it closed", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-179", ["Chairman session: no run reads Ready to merge."])], { now: 1_000 });
  const answer = closeCheck(seeded, "A11-179#1", { request: { result: "failed", evidence: "  A11-174 read Ready to merge while red  ", by: "person" }, now: 2_000 });
  assert.ok(answer.ok);
  assert.deepEqual(answer.check, { ...seeded.checks["A11-179#1"], state: "failed", result: "A11-174 read Ready to merge while red", closedBy: "person", closedAt: 2_000 });
  assert.deepEqual(closeCheck(answer.file, "A11-179#1", { request: { result: "passed", evidence: "ok", by: "agent" }, now: 3_000 }),
    { ok: false, status: 409, error: "A11-179#1 is already failed, closed by a person: A11-174 read Ready to merge while red" });
  assert.deepEqual(closeCheck(seeded, "A11-179#2", { request: { result: "passed", evidence: "ok", by: "person" }, now: 3_000 }), { ok: false, status: 404, error: "no After-merge check A11-179#2" });
});

test("A11-277: evidence is one line of 1 to 300 characters", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-1", ["Chairman session: a check."])], { now: 1_000 });
  const close = (evidence: string) => closeCheck(seeded, "A11-1#1", { request: { result: "passed", evidence, by: "person" }, now: 2_000 });
  assert.deepEqual(close(" ".repeat(3)), { ok: false, status: 400, error: "evidence must say, in one line, what was seen" });
  assert.deepEqual(close("one\ntwo"), { ok: false, status: 400, error: "evidence must be one line" });
  assert.deepEqual(close("x".repeat(EVIDENCE_CHARS + 1)), { ok: false, status: 400, error: "evidence must be at most 300 characters" });
  assert.equal(close("x".repeat(EVIDENCE_CHARS)).ok, true);
});

test("A11-277: a failed check's follow-up text is pre-filled from the check, and is decided once", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-235", ["Chairman session: the next major arrives as a ticket."])], { now: 1_000 });
  const failed = closed(seeded, "A11-235#1", { result: "failed" });
  assert.equal(followUpText(failed.checks["A11-235#1"]), [
    "Follow-up to A11-235: its after-merge check failed.", "", "The check: Chairman session: the next major arrives as a ticket.", "What was seen: the board showed it", "", "Related: A11-235.",
  ].join("\n"));
  assert.equal(followUpText({ ...failed.checks["A11-235#1"], noResult: true }).split("\n", 1)[0], "Follow-up to A11-235: its after-merge check got no result.");
  const decided = decideFollowUp(failed, "A11-235#1", "w-17");
  assert.ok(decided.ok);
  assert.equal(decided.check.followUp, "w-17");
  assert.deepEqual(decideFollowUp(decided.file, "A11-235#1", null), { ok: false, status: 409, error: "A11-235#1's follow-up is decided already: writer request w-17" });
  assert.deepEqual(decideFollowUp(seeded, "A11-235#1", null), { ok: false, status: 409, error: "A11-235#1 is open, and only a failed check has a follow-up" });
});

test("A11-277: the close is posted from fixed words, the evidence (or the reason) and who closed it", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-202", ["Chairman session: the board at / is Atomaut."])], { now: 1_000 });
  const superseded = closeCheck(seeded, "A11-202#1", { request: { result: "superseded", evidence: "the route this checked was replaced by A11-217's", by: "agent" }, now: 2_000 });
  assert.ok(superseded.ok);
  assert.equal(closeComment(superseded.check), [
    "After-merge check superseded: Chairman session: the board at / is Atomaut.", "Reason: the route this checked was replaced by A11-217's", "Closed by a verifier run on the ticket board.",
  ].join("\n"));
  assert.equal(closeComment(closed(seeded, "A11-202#1").checks["A11-202#1"]).split("\n", 2)[1], "Evidence: the board showed it");
});

test("A11-277: a closed check is kept 30 days once no run lists it, and an open one is never pruned", () => {
  const runs = [run("A11-1", ["Chairman session: one.", "Chairman session: two."])];
  const file = closed(seedChecks(emptyChecks(), runs, { now: 0 }), "A11-1#1", { result: "passed", at: 1_000 });
  const later = 1_000 + CLOSED_KEPT_MS + 1;
  assert.equal(pruneChecks(file, 1_000 + CLOSED_KEPT_MS, new Set()), file, "kept for 30 days");
  assert.equal(pruneChecks(file, later, listedIds(file, runs)), file, "kept while its run still lists it, so it is not copied again, open");
  const pruned = pruneChecks(file, later, new Set());
  assert.deepEqual(Object.keys(pruned.checks), ["A11-1#2"], "then dropped; the open check stays");
});

test("A11-277: a row's age is in its largest whole unit", () => {
  assert.equal(ageOf(0, 12 * 60_000), "12 min");
  assert.equal(ageOf(0, 5 * 60 * 60_000 + 59 * 60_000), "5 h");
  assert.equal(ageOf(0, 3 * DAY + 1), "3 d");
  assert.equal(ageOf(10, 0), "0 min", "a clock behind the listing reads no age");
});

test("A11-277: a post is claimed only while the close is still to be posted", () => {
  const seeded = seedChecks(emptyChecks(), [run("A11-1", ["Chairman session: a check."])], { now: 1_000 });
  assert.equal(claimPost(seeded, "A11-1#1"), seeded, "an open check is not posted");
  const done = closed(seeded, "A11-1#1");
  const claimed = claimPost(done, "A11-1#1");
  assert.equal(claimed.checks["A11-1#1"].posted, true);
  assert.equal(claimPost(claimed, "A11-1#1"), claimed, "a claimed post is not claimed twice");
  assert.equal(releasePost(claimed, "A11-1#1").checks["A11-1#1"].posted, undefined, "a released post is to be posted again");
  assert.equal(markUnpostable(done, "A11-1#1").checks["A11-1#1"].posted, false);
});

test("A11-277: a ticket run again and merged after its check was closed lists its line again, once the old close is posted", () => {
  const first = run("A11-145", ["Chairman session: the laptop run shows 3 of 3."], 1_000);
  const done = closed(seedChecks(emptyChecks(), [first], { now: 1_000 }), "A11-145#1", { result: "passed", at: 2_000 });
  const again = run("A11-145", ["Chairman session: the laptop run shows 3 of 3."], 3_000);
  assert.equal(seedChecks(done, [again], { now: 4_000 }), done, "not while the old close is still to be posted");
  const posted = claimPost(done, "A11-145#1");
  assert.deepEqual([seedChecks(posted, [again], { now: 4_000 }).checks["A11-145#1"].state, seedChecks(posted, [again], { now: 4_000 }).checks["A11-145#1"].listedAt], ["open", 3_000]);
  assert.equal(seedChecks(posted, [first], { now: 4_000 }), posted, "the run that listed it before does not list it again");
});

test("HEY-25: a line a later run lists where an earlier run's open check of another line stands gets a check of its own, and the earlier one stays", () => {
  const [OLD, NEW] = ["The release manager: the old line.", "The new line."];
  const before = seedChecks(emptyChecks(), [run("A11-145", [OLD], 1_000)], { now: 1_000 });
  const again = [run("A11-145", [NEW], 3_000)];
  const planned = new Map([["A11-145", [{ line: NEW, runner: "board" as const, evidence: "x" }]]]);
  assert.deepEqual([...ticketsToSeed(before, again)], ["A11-145"], "its plan is read for the new line");
  const seeded = seedChecks(before, again, { now: 4_000, planned });
  assert.deepEqual(Object.values(seeded.checks).map(({ id, line, runner }) => [id, line, runner]), [["A11-145#1", OLD, "agent"], ["A11-145#2", NEW, "board"]]);
  assert.equal(seedChecks(seeded, again, { now: 5_000, planned }), seeded, "seeding again changes nothing");
  assert.deepEqual(recordsOfListed(seeded, again[0])?.map(({ id }) => id), ["A11-145#2"], "the run's line is read from its own check");
});

test("HEY-25: a check given to a later run's line past an earlier one is not copied again once both are closed and posted, and neither is pruned", () => {
  const before = seedChecks(emptyChecks(), [run("A11-145", ["The old line."], 1_000)], { now: 1_000 });
  const again = [run("A11-145", ["The new line."], 3_000)];
  const seeded = seedChecks(before, again, { now: 4_000 });
  const both = closed(closed(seeded, "A11-145#1", { result: "passed", at: 5_000 }), "A11-145#2", { result: "passed", at: 5_000 });
  const posted = claimPost(claimPost(both, "A11-145#1"), "A11-145#2");
  assert.equal(seedChecks(posted, again, { now: 6_000 }), posted);
  assert.equal(pruneChecks(posted, 5_000 + CLOSED_KEPT_MS + 1, listedIds(posted, again)), posted, "both are kept while the run lists the line");
});

test("HEY-25: lines a later run lists in another order keep their open checks, and no line is copied twice", () => {
  const [ONE, TWO] = ["The first line.", "The second line."];
  const before = seedChecks(emptyChecks(), [run("A11-145", [ONE, TWO], 1_000)], { now: 1_000 });
  const swapped = [run("A11-145", [TWO, ONE], 3_000)];
  assert.equal(seedChecks(before, swapped, { now: 4_000 }), before);
  assert.deepEqual(recordsOfListed(before, swapped[0])?.map(({ line }) => line), [TWO, ONE]);
});

test("A11-277: a line its plan names takes the plan's runner, escalation item, watch from the seeding and evidence, a moved line matched by the Before-merge line it was, and the last bullet decides", () => {
  const moved = "A real update installs the UI. Chairman session, after merge (moved by the planner: it needs a published release).";
  const runs = [run("A11-260", ["The next major arrives as a ticket.", moved, "The chairman: the note is posted."], 1_000)];
  const planned = new Map([["A11-260", [
    { line: "The next major arrives as a ticket.", runner: "agent", evidence: "an earlier bullet" },
    { line: "The next major arrives as a ticket.", runner: "board", observe: { kind: "sweep-ticket" }, evidence: "the ticket the sweep files" },
    { line: "A real update installs the UI.", runner: "agent", evidence: "the update's log" },
  ] as const]]);
  const seeded = seedChecks(emptyChecks(), runs, { now: 9_000, planned }).checks;
  assert.deepEqual([seeded["A11-260#1"].runner, seeded["A11-260#1"].observe, seeded["A11-260#1"].evidence], ["board", { spec: { kind: "sweep-ticket" }, from: 9_000 }, "the ticket the sweep files"]);
  assert.deepEqual([seeded["A11-260#2"].runner, seeded["A11-260#2"].evidence], ["agent", "the update's log"]);
  assert.deepEqual([seeded["A11-260#3"].runner, "evidence" in seeded["A11-260#3"]], ["agent", false], "a line the plan does not name is an agent's");
  assert.deepEqual([...ticketsToSeed(emptyChecks(), runs)], ["A11-260"]);
  assert.deepEqual([...ticketsToSeed({ checks: seeded }, runs)], [], "a ticket whose lines are all seeded needs no plan read");
});

const record = (id: string, fields: Partial<CheckRecord> = {}): CheckRecord => ({ id, key: id.split("#", 1)[0], url: null, line: "a line", owner: null, runner: "agent", listedAt: 0, state: "open", ...fields });
const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });

test("A11-302: a check is the org's unless it waits on the person for an item of the escalation list", () => {
  assert.deepEqual([
    record("A11-1#1"), record("A11-1#2", { runner: "board" }), record("A11-1#3", { runner: "person", escalation: "legal" }), record("A11-1#4", { runner: "person" }),
    record("A11-1#5", { runner: "person", escalation: "lunch" }), record("A11-1#6", { runner: "session" }),
  ].map(isOrgCheck), [true, true, false, true, true, true]);
});

test("A11-302: the migration is owed by an open check on the retired session runner, or a person's on no item of the list, and not by one it already rewrote", () => {
  assert.deepEqual([
    record("A11-1#1", { runner: "session" }), record("A11-1#2", { runner: "person" }), record("A11-1#3", { runner: "person", escalation: "outward" }), record("A11-1#4"),
    record("A11-1#5", { runner: "session", state: "passed" }), record("A11-1#6", { runner: "session", migrated: { from: "session", at: 5 } }),
  ].map(isUnmigrated), [true, true, false, false, false, false]);
});

test("A11-302: the pool bar counts the open org checks older than three days, not those inside their watched window or waiting on the person", () => {
  const now = 10 * DAY;
  const window = { spec: { kind: "run-log" as const, event: "finished" as const, pass: "absent" as const, windowMs: 7 * DAY }, from: 0, began: 8 * DAY };
  const file = fileOf(
    record("A11-1#1", { listedAt: now - 3 * DAY - 1 }), record("A11-1#2", { listedAt: now - 3 * DAY }), record("A11-1#3", { runner: "session", listedAt: 0 }),
    record("A11-1#4", { runner: "board", observe: window, listedAt: 0 }), record("A11-1#5", { runner: "person", escalation: "legal", listedAt: 0 }),
    record("A11-1#6", { listedAt: 0, state: "passed" }), record("A11-1#7", { listedAt: 0, migrated: { from: "session", at: now - DAY } }),
  );
  assert.deepEqual(staleOrgChecks(file, now).map(({ id }) => id), ["A11-1#1", "A11-1#3"], "older than three days; a window not closed, the person's, a closed one and a freshly migrated one are not counted");
  assert.deepEqual(orgCounts(file, now), { open: 5, stale: 2 });
  assert.equal(ORG_STALE_MS, 3 * DAY);
  assert.deepEqual(staleOrgChecks(file, now + 6 * DAY).map(({ id }) => id), ["A11-1#1", "A11-1#2", "A11-1#3", "A11-1#4", "A11-1#7"], "a window that has closed counts again");
});

test("A11-361: the pool bar does not count an agent check scheduled for a due time that has not come, nor one parked on a capability whose ticket is filed", () => {
  const now = 10 * DAY;
  const file = fileOf(
    record("A11-1#1", { listedAt: 0, dueAt: now + DAY }), record("A11-1#2", { listedAt: 0, needs: { capability: "board-key", why: "x", request: "f1" } }),
    record("A11-1#3", { listedAt: 0, needs: { capability: "board-key", why: "x" } }), record("A11-1#4", { listedAt: 0, dueAt: now - 1 }),
  );
  assert.deepEqual(staleOrgChecks(file, now).map(({ id }) => id), ["A11-1#3", "A11-1#4"], "scheduled and parked-with-a-ticket are waiting; unfiled and past due are stale");
});

test("HEY-470: a check waiting on its work ticket is not counted stale; one with no ticket asked for, or given back after it, is", () => {
  const work = { title: "Record it", from: "plan" as const };
  const file = fileOf(
    record("A11-1#1", { listedAt: 0, runner: "ticket", work: { ...work, request: "f1" } }), record("A11-1#2", { listedAt: 0, runner: "ticket", work }),
    record("A11-1#3", { listedAt: 0, runner: "agent", work: { ...work, request: "f1", doneBy: "HEY-9" } }),
  );
  assert.deepEqual(staleOrgChecks(file, 10 * DAY).map(({ id }) => id), ["A11-1#2", "A11-1#3"]);
});
