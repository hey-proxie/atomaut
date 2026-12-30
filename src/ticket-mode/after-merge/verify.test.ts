import assert from "node:assert/strict";
import { test } from "node:test";

import { BOARD_LINES_2026_10_25 } from "./board-lines-fixture.ts";
import { type ChecksFile, closeCheck, emptyChecks } from "./checks.ts";
import { seedChecks } from "./checks/seeding.ts";
import { auditChecks, isUnmigrated } from "./checks/standing.ts";
import { check, DAY, ENTRIES,fileOf, NOW } from "./verify.test.support.ts";
import { verifierRequest, verifyOutcomeOf } from "./verify.ts";
import type { MigrationEntry, ReadAgainOutcome } from "./verify.types.ts";
import { isCheckRun } from "./verify/check-runs.ts";
import { applyMigration, unmigratedChecks } from "./verify/migration-apply.ts";
import { migrationOf } from "./verify/migration-outcome.ts";
import { verifierBriefSections } from "./verify/verifier-brief.ts";


test("A11-302: a verifier run's outcome is passed, failed or superseded with one line of evidence, and nothing else", () => {
  assert.deepEqual(verifyOutcomeOf({ kind: "passed", evidence: "  the doctor shows 0.5.0  " }), { kind: "passed", evidence: "the doctor shows 0.5.0" });
  assert.deepEqual(verifyOutcomeOf({ kind: "failed", evidence: "still 0.4.1" }), { kind: "failed", evidence: "still 0.4.1" });
  assert.deepEqual(verifyOutcomeOf({ kind: "superseded", evidence: "that machine is retired" }), { kind: "superseded", evidence: "that machine is retired" });
  assert.match(String(verifyOutcomeOf({ kind: "created" })), /ends on "passed", "failed", "superseded", "cannot-run-here", "read-again" or "needs-work", not "created"/);
  assert.match(String(verifyOutcomeOf({ kind: "passed" })), /gives no evidence/);
  assert.match(String(verifyOutcomeOf({ kind: "passed", evidence: "one\ntwo" })), /evidence must be one line/);
  const longEvidence = "x".repeat(301);
  assert.match(String(verifyOutcomeOf({ kind: "passed", evidence: longEvidence })), /at most 300 characters/);
});

test("A11-361: a verifier run may end cannot-run-here, naming the one thing this host lacks, and that is no pass, fail or supersede", () => {
  assert.deepEqual(verifyOutcomeOf({ kind: "cannot-run-here", needs: " Chairman Mac ", evidence: "needs the chairman's Mac" }), { kind: "cannot-run-here", needs: "chairman-mac", evidence: "needs the chairman's Mac" });
  assert.match(String(verifyOutcomeOf({ kind: "cannot-run-here", evidence: "needs a Mac" })), /names no `needs`/);
  assert.match(String(verifyOutcomeOf({ kind: "cannot-run-here", needs: "the Mac, and the board key!", evidence: "two things" })), /names no `needs`/);
  assert.match(String(verifyOutcomeOf({ kind: "cannot-run-here", needs: "board-key" })), /gives no evidence/);
  const brief = verifierBriefSections(check("A11-314#1", { runner: "agent" }), "/d");
  assert.ok(brief.includes("`cannot-run-here`") && brief.includes('"needs": "chairman-mac"'), "the brief offers the outcome with its shape");
  assert.ok(!/needs something you cannot do from here, that is a/.test(brief), "and no longer tells a run to fail a check it could not run");
});

test("A11-302: the verifier's brief carries the check's ticket, its line quoted, the plan's evidence spec, the outcome file and the three results, and says to change nothing", () => {
  const brief = verifierBriefSections(check("A11-310#1", { runner: "agent", evidence: "run the doctor on the host and quote the version line" }), "/state/writer/c1");
  for (const words of ["# Verify an After-merge check: A11-310#1", "**Ticket:** A11-310 (https://linear.app/a11ign/issue/A11-310)", "> Chairman session: re-running onboard on the laptop reads cleanly.",
    "run the doctor on the host and quote the version line", "Write `/state/writer/c1/outcome.json`", "`passed`", "`failed`", "`superseded`", "change nothing", "nobody will answer a question"]) {
    assert.ok(brief.includes(words), words);
  }
  assert.ok(brief.includes("one line saying what you saw, and where") === false, "the plan's spec is used when it has one");
  assert.ok(verifierBriefSections(check("A11-310#2", { runner: "agent" }), "/d").includes("one line saying what you saw, and where"), "and a default when it has none");
  assert.equal(verifierRequest(check("A11-310#1")), "Verify A11-310#1: Chairman session: re-running onboard on the laptop reads cleanly.");
  assert.deepEqual(["verify", "migrate", "quick", "grill"].map(isCheckRun), [true, true, false, false]);
});

test("HEY-22: the verifier's brief says how to ask what a page left open showed through an update, that the read changes nothing, and that no page reported is not passed", () => {
  const brief = verifierBriefSections(check("A11-217#1", { runner: "agent", line: "The next auto-update shows Updating, then Back, on a page left open." }), "/d");
  const paragraph = brief.slice(brief.indexOf("run `atomaut ticket:page-reports`")).split("\n\n", 1)[0];
  assert.ok(brief.includes("run `atomaut ticket:page-reports`"), "the command");
  assert.ok(paragraph.includes("It is read-only and needs no board key"), "and that it only reads, in the same paragraph");
  assert.ok(paragraph.includes("no page reported the update"), "what it says when none did");
  assert.ok(paragraph.includes("end on `cannot-run-here` with `needs: \"open-board-page\"`, never `passed`"), "which is not verified, and never passed");
  assert.ok(paragraph.includes("`Back only`"), "and what a page that showed no Updating says");
  assert.deepEqual(verifyOutcomeOf({ kind: "cannot-run-here", needs: "open-board-page", evidence: "no page reported the update to v0.324.0" }), { kind: "cannot-run-here", needs: "open-board-page", evidence: "no page reported the update to v0.324.0" }, "the outcome the brief names is one the board reads");
});

test("A11-302: the migration rewrites a session check as a board check whose watch begins now, supersedes another with the pass's reason, and keeps a person's on its item", () => {
  const file = fileOf(
    check("A11-294#1", { line: "Chairman session: no `lost in a restart` crash for a starting run in the run log for a week.", sentAt: 5, overdueAt: 6 }),
    check("A11-225#1"), check("A11-233#1", { runner: "person", owner: "The chairman" }), check("A11-186#1"), check("A11-999#1", { runner: "agent" }),
  );
  const entries = migrationOf(ENTRIES) as MigrationEntry[];
  const migrated = applyMigration(file, entries, NOW);
  const board = migrated.checks["A11-294#1"];
  assert.deepEqual([board.runner, board.observe, board.evidence, board.migrated, board.sentAt, board.overdueAt], [
    "board", { spec: { kind: "run-log", event: "finished", match: "lost in a restart", pass: "absent", windowMs: 7 * DAY }, from: NOW }, "the run log, quoted if a run was lost", { from: "session", at: NOW }, undefined, undefined,
  ]);
  const superseded = migrated.checks["A11-186#1"];
  assert.deepEqual([superseded.state, superseded.result, superseded.closedBy, superseded.closedAt], ["superseded", "the laptop is not in use, so its onboarding is not run", "board", NOW]);
  assert.deepEqual([migrated.checks["A11-233#1"].runner, migrated.checks["A11-233#1"].escalation, migrated.checks["A11-233#1"].migrated?.from], ["person", "legal", "person"]);
  assert.equal(migrated.checks["A11-999#1"], file.checks["A11-999#1"], "a check that was not on the retired runner is not touched");
  assert.equal(applyMigration(migrated, entries, NOW + DAY), migrated, "and a second pass over the same answers changes nothing");
  assert.deepEqual(unmigratedChecks(migrated).map(({ id }) => id), [], "none is left on the retired runner");
});


test("A11-302: the 33 session checks of the board's list are each given a runner of the org's or superseded by one pass, and the audit of the Done-when then holds", () => {
  const byKey = new Map<string, string[]>();
  for (const [key, line] of BOARD_LINES_2026_10_25) byKey.set(key, [...(byKey.get(key) ?? []), line]);
  const listed = [...byKey].map(([key, lines]) => ({ ticket: { key }, finishedAt: NOW - 8 * DAY, afterMerge: lines.map((line) => ({ line, owner: null })) }));
  const seeded = seedChecks(emptyChecks(), listed, { now: NOW });
  const before: ChecksFile = { checks: Object.fromEntries(Object.values(seeded.checks).map((one) => [one.id, { ...one, runner: "session" as const, sentAt: NOW - 8 * DAY }])) };
  assert.equal(unmigratedChecks(before).length, 33);
  assert.equal(auditChecks(before, NOW).ok, false);
  assert.deepEqual(auditChecks(before, NOW).unmigrated.length, 33);
  const answers = unmigratedChecks(before).map((one): Record<string, unknown> => {
    if (one.key === "A11-233") return { id: one.id, runner: "person", escalation: "legal", evidence: "the person's choice, recorded on the ticket" };
    if (/laptop/i.test(one.line)) return { id: one.id, runner: "superseded", reason: "the laptop is not in use, so this check cannot be run" };
    if (/next/i.test(one.line)) return { id: one.id, runner: "board", observe: "wake", evidence: "the board's log of the event" };
    return { id: one.id, runner: "agent", evidence: "run the command on the host and quote what it prints" };
  });
  const entries = migrationOf({ kind: "migrated", checks: answers }) as MigrationEntry[];
  assert.ok(Array.isArray(entries), String(entries));
  const after = applyMigration(before, entries, NOW);
  const runners = Object.values(after.checks).map((one) => (one.state === "open" ? one.runner : one.state));
  assert.deepEqual(Object.fromEntries(["board", "agent", "person", "superseded"].map((kind) => [kind, runners.filter((each) => each === kind).length])), { board: 14, agent: 12, person: 1, superseded: 6 });
  assert.equal(runners.includes("session"), false);
  assert.equal(Object.values(after.checks).some(isUnmigrated), false);
  assert.deepEqual(auditChecks(after, NOW), { ok: true, unmigrated: [], stale: [] }, "no open check is on the session, and every open org check is at most 3 days old (its clock is the migration's)");
  assert.equal(auditChecks(after, NOW + 4 * DAY).stale.length, 12, "four days on, the 12 agent checks nobody has settled are counted, as the pool bar counts them; the 14 board checks are inside their week");
  assert.equal(auditChecks(after, NOW + 8 * DAY).stale.length, 26, "and once the board's week is out, those it did not settle are counted too");
  assert.equal(closeCheck(after, "A11-233#1", { request: { result: "passed", evidence: "the person chose", by: "person" }, now: NOW }).ok, true);
});

test("HEY-220: a verifier run may end read-again, naming the ISO time to read the check again, and the brief says never to pass on part of the data", () => {
  assert.deepEqual(verifyOutcomeOf({ kind: "read-again", readAgainAt: "2026-12-27T00:00:00Z", evidence: " the log covers 3 of 7 days " }), { kind: "read-again", readAgainAt: Date.parse("2026-12-27T00:00:00Z"), evidence: "the log covers 3 of 7 days" });
  assert.match(String(verifyOutcomeOf({ kind: "read-again", evidence: "3 of 7 days" })), /names no `readAgainAt`/);
  assert.match(String(verifyOutcomeOf({ kind: "read-again", readAgainAt: "next week", evidence: "3 of 7 days" })), /names no `readAgainAt`/);
  for (const loose of ["12/27/2026", "Dec 27, 2026", "2026-12-27 00:00:00", "2026-13-45", "1800000000000"]) assert.match(String(verifyOutcomeOf({ kind: "read-again", readAgainAt: loose, evidence: "3 of 7 days" })), /names no `readAgainAt`/, loose);
  assert.equal((verifyOutcomeOf({ kind: "read-again", readAgainAt: "2026-12-27", evidence: "3 of 7 days" }) as ReadAgainOutcome).readAgainAt, Date.parse("2026-12-27"));
  assert.match(String(verifyOutcomeOf({ kind: "read-again", readAgainAt: 1_800_000_000_000, evidence: "3 of 7 days" })), /names no `readAgainAt`/);
  assert.match(String(verifyOutcomeOf({ kind: "read-again", readAgainAt: "2026-12-27T00:00:00Z" })), /gives no evidence/);
  const brief = verifierBriefSections(check("A11-314#1", { runner: "agent" }), "/d");
  assert.ok(brief.includes("Then end on one of six outcomes") && brief.includes('"readAgainAt": "2026-12-27T00:00:00Z"') && brief.includes("Never `passed` on part of the data"), "the brief offers the outcome with its shape");
});

test("HEY-328: the brief says the run has 60 minutes from its start, and how a check that cannot finish in them ends", () => {
  const brief = verifierBriefSections(check("A11-314#1", { runner: "agent" }), "/d");
  assert.ok(brief.includes("You have 60 minutes from your start"));
  assert.ok(brief.includes('A check that cannot finish in that time, with time left to write your outcome, ends `cannot-run-here` with `needs: "longer-verifier-run"`: end so without starting the wait.'));
  assert.deepEqual(verifyOutcomeOf({ kind: "cannot-run-here", needs: "longer-verifier-run", evidence: "the line asks for a 2-hour watch" }), { kind: "cannot-run-here", needs: "longer-verifier-run", evidence: "the line asks for a 2-hour watch" });
});

test("HEY-470: a verifier run may end needs-work, naming the work in one line of at most 80 characters", () => {
  const evidence = "no recording of this release exists yet";
  assert.deepEqual(verifyOutcomeOf({ kind: "needs-work", ticket: " Record the start page twice ", evidence }), { kind: "needs-work", ticket: "Record the start page twice", evidence });
  for (const ticket of [undefined, "", "a\nb", "x".repeat(81)]) assert.match(String(verifyOutcomeOf({ kind: "needs-work", ticket, evidence })), /names no `ticket`: the title of the work on one line of at most 80 characters/, JSON.stringify(ticket));
});

test("HEY-469: a read-again may name what it waits for, and one that is not one refuses the outcome with the shape", () => {
  const outcome = { kind: "read-again", readAgainAt: "2026-12-27T07:00:00Z", evidence: "no release yet" };
  const waitsFor = { pullRequest: "https://github.com/a11ign/control/pull/9", until: "released" };
  assert.deepEqual(verifyOutcomeOf({ ...outcome, waitsFor }), { kind: "read-again", readAgainAt: Date.parse(outcome.readAgainAt), evidence: "no release yet", waitsFor });
  assert.match(String(verifyOutcomeOf({ ...outcome, waitsFor: { pullRequest: "#9" } })), /`waitsFor` is not one: give \{ "pullRequest"/);
  assert.deepEqual(verifyOutcomeOf({ kind: "passed", evidence: "seen", waitsFor: "x" }), { kind: "passed", evidence: "seen" });
});
