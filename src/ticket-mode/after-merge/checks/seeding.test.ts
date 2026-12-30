// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyChecks } from "../checks.ts";
import { claimPost } from "./posting.ts";
import { closed,run } from "./records.test.support.ts";
import { UNPLANNED_RUNNER } from "./runners.ts";
import { CLOSED_KEPT_MS, listedIds, pruneChecks, recordsOfListed, seedChecks, ticketsToSeed } from "./seeding.ts";

test("A11-302: a line no plan names a runner for is an agent's, whoever the line names, and never the person's session", () => {
  assert.equal(UNPLANNED_RUNNER, "agent");
  const lines = ["Chairman session: the next major arrives as a ticket.", "On the agents host: the log shows it.", "The chairman chooses the name.", "The release manager signs it off.", "a line with no owner"];
  const seeded = seedChecks(emptyChecks(), [run("A11-302", lines, 1000)], { now: 9000 });
  assert.deepEqual(Object.values(seeded.checks).map((one) => one.runner), ["agent", "agent", "agent", "agent", "agent"], "no seeded check names the session as its runner");
});

test("A11-277: a run's listed lines are copied once, each with its owner read again from the line and its run's finish as when it was listed", () => {
  const runs = [run("A11-178", ["Chairman session: the next partial step goes back to In Progress.", "a line with no owner"], 1000), run("A11-233", ["The chairman chooses the name."])];
  const seeded = seedChecks(emptyChecks(), runs, { now: 9000 });
  assert.deepEqual(Object.keys(seeded.checks), ["A11-178#1", "A11-178#2", "A11-233#1"]);
  assert.deepEqual(seeded.checks["A11-178#1"], {
    id: "A11-178#1", key: "A11-178", url: "https://linear.app/a11ign/issue/A11-178", line: "Chairman session: the next partial step goes back to In Progress.", owner: "Chairman session", runner: "agent",
    listedAt: 1000, state: "open",
  }, "the owner the run recorded (null, from the old reader) is read again");
  assert.equal(seeded.checks["A11-233#1"].listedAt, 9000, "a run with no finish is listed at the sweep");
  assert.equal(seeded.checks["A11-233#1"].runner, "agent", "a person's check needs an escalation item, which only a plan names");
  assert.equal(seeded.checks["A11-178#2"].owner, null);
  assert.equal(seedChecks(seeded, runs, { now: 10_000 }), seeded, "seeding again changes nothing");
  const passed = closed(seeded, "A11-178#1");
  assert.equal(seedChecks(passed, runs, { now: 10_000 }).checks["A11-178#1"].state, "passed", "a closed check is never copied again");
});

test("A11-277: a closed check is kept 30 days once no run lists it, and an open one is never pruned", () => {
  const runs = [run("A11-1", ["Chairman session: one.", "Chairman session: two."])];
  const file = closed(seedChecks(emptyChecks(), runs, { now: 0 }), "A11-1#1", { result: "passed", at: 1000 });
  const later = 1000 + CLOSED_KEPT_MS + 1;
  assert.equal(pruneChecks(file, 1000 + CLOSED_KEPT_MS, new Set()), file, "kept for 30 days");
  assert.equal(pruneChecks(file, later, listedIds(file, runs)), file, "kept while its run still lists it, so it is not copied again, open");
  const pruned = pruneChecks(file, later, new Set());
  assert.deepEqual(Object.keys(pruned.checks), ["A11-1#2"], "then dropped; the open check stays");
});

test("A11-277: a ticket run again and merged after its check was closed lists its line again, once the old close is posted", () => {
  const first = run("A11-145", ["Chairman session: the laptop run shows 3 of 3."], 1000);
  const done = closed(seedChecks(emptyChecks(), [first], { now: 1000 }), "A11-145#1", { result: "passed", at: 2000 });
  const again = run("A11-145", ["Chairman session: the laptop run shows 3 of 3."], 3000);
  assert.equal(seedChecks(done, [again], { now: 4000 }), done, "not while the old close is still to be posted");
  const posted = claimPost(done, "A11-145#1");
  assert.deepEqual([seedChecks(posted, [again], { now: 4000 }).checks["A11-145#1"].state, seedChecks(posted, [again], { now: 4000 }).checks["A11-145#1"].listedAt], ["open", 3000]);
  assert.equal(seedChecks(posted, [first], { now: 4000 }), posted, "the run that listed it before does not list it again");
});

test("HEY-25: a line a later run lists where an earlier run's open check of another line stands gets a check of its own, and the earlier one stays", () => {
  const [OLD, NEW] = ["The release manager: the old line.", "The new line."];
  const before = seedChecks(emptyChecks(), [run("A11-145", [OLD], 1000)], { now: 1000 });
  const again = [run("A11-145", [NEW], 3000)];
  const planned = new Map([["A11-145", [{ line: NEW, runner: "board" as const, evidence: "x" }]]]);
  assert.deepEqual([...ticketsToSeed(before, again)], ["A11-145"], "its plan is read for the new line");
  const seeded = seedChecks(before, again, { now: 4000, planned });
  assert.deepEqual(Object.values(seeded.checks).map(({ id, line, runner }) => [id, line, runner]), [["A11-145#1", OLD, "agent"], ["A11-145#2", NEW, "board"]]);
  assert.equal(seedChecks(seeded, again, { now: 5000, planned }), seeded, "seeding again changes nothing");
  assert.deepEqual(recordsOfListed(seeded, again[0])?.map(({ id }) => id), ["A11-145#2"], "the run's line is read from its own check");
});

test("HEY-25: a check given to a later run's line past an earlier one is not copied again once both are closed and posted, and neither is pruned", () => {
  const before = seedChecks(emptyChecks(), [run("A11-145", ["The old line."], 1000)], { now: 1000 });
  const again = [run("A11-145", ["The new line."], 3000)];
  const seeded = seedChecks(before, again, { now: 4000 });
  const both = closed(closed(seeded, "A11-145#1", { result: "passed", at: 5000 }), "A11-145#2", { result: "passed", at: 5000 });
  const posted = claimPost(claimPost(both, "A11-145#1"), "A11-145#2");
  assert.equal(seedChecks(posted, again, { now: 6000 }), posted);
  assert.equal(pruneChecks(posted, 5000 + CLOSED_KEPT_MS + 1, listedIds(posted, again)), posted, "both are kept while the run lists the line");
});

test("HEY-25: lines a later run lists in another order keep their open checks, and no line is copied twice", () => {
  const [ONE, TWO] = ["The first line.", "The second line."];
  const before = seedChecks(emptyChecks(), [run("A11-145", [ONE, TWO], 1000)], { now: 1000 });
  const swapped = [run("A11-145", [TWO, ONE], 3000)];
  assert.equal(seedChecks(before, swapped, { now: 4000 }), before);
  assert.deepEqual(recordsOfListed(before, swapped[0])?.map(({ line }) => line), [TWO, ONE]);
});

test("A11-277: a line its plan names takes the plan's runner, escalation item, watch from the seeding and evidence, a moved line matched by the Before-merge line it was, and the last bullet decides", () => {
  const moved = "A real update installs the UI. Chairman session, after merge (moved by the planner: it needs a published release).";
  const runs = [run("A11-260", ["The next major arrives as a ticket.", moved, "The chairman: the note is posted."], 1000)];
  const planned = new Map([["A11-260", [
    { line: "The next major arrives as a ticket.", runner: "agent", evidence: "an earlier bullet" },
    { line: "The next major arrives as a ticket.", runner: "board", observe: { kind: "sweep-ticket" }, evidence: "the ticket the sweep files" },
    { line: "A real update installs the UI.", runner: "agent", evidence: "the update's log" },
  ] as const]]);
  const seeded = seedChecks(emptyChecks(), runs, { now: 9000, planned }).checks;
  assert.deepEqual([seeded["A11-260#1"].runner, seeded["A11-260#1"].observe, seeded["A11-260#1"].evidence], ["board", { spec: { kind: "sweep-ticket" }, from: 9000 }, "the ticket the sweep files"]);
  assert.deepEqual([seeded["A11-260#2"].runner, seeded["A11-260#2"].evidence], ["agent", "the update's log"]);
  assert.deepEqual([seeded["A11-260#3"].runner, "evidence" in seeded["A11-260#3"]], ["agent", false], "a line the plan does not name is an agent's");
  assert.deepEqual([...ticketsToSeed(emptyChecks(), runs)], ["A11-260"]);
  assert.deepEqual([...ticketsToSeed({ checks: seeded }, runs)], [], "a ticket whose lines are all seeded needs no plan read");
});
