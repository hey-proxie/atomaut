import assert from "node:assert/strict";
import { test } from "node:test";

import { BOARD_LINES_2026_10_25 } from "./board-lines-fixture.ts";
import { type CheckRecord, type ChecksFile, closeCheck, emptyChecks } from "./checks.ts";
import { seedChecks } from "./checks/seeding.ts";
import { auditChecks, isUnmigrated } from "./checks/standing.ts";
import { verifierRequest, verifyOutcomeOf } from "./verify.ts";
import type { MigrationEntry, ReadAgainOutcome } from "./verify.types.ts";
import { isCheckRun } from "./verify/check-runs.ts";
import { applyMigration, giveToAgent, unmigratedChecks } from "./verify/migration-apply.ts";
import { migrationBriefSections } from "./verify/migration-brief.ts";
import { migrationOf } from "./verify/migration-outcome.ts";
import { verifierBriefSections } from "./verify/verifier-brief.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#", 1)[0], url: `https://linear.app/a11ign/issue/${id.split("#", 1)[0]}`, line: "Chairman session: re-running onboard on the laptop reads cleanly.", owner: "Chairman session", runner: "session", listedAt: NOW - 10 * DAY, state: "open", ...over,
});
const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });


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

test("HEY-412: the verifier's brief names the planted failure as the one change it may make, what its exits mean, and that its errors are not noise", () => {
  const brief = verifierBriefSections(check("HEY-364#1", { runner: "agent", line: "A planted failure of a unit shows within a minute." }), "/d");
  const paragraph = brief.split("\n").find((line) => line.includes("`atomaut ticket:plant-failure`")) ?? "";
  for (const words of ["The one change you may make", "for a line that asks for a planted failure", "Exit 1: the check fails", "end `cannot-run-here` with `needs: \"plant-failing-unit\"`",
    "Errors of `atomaut-planted-failure-` units are the plant, not noise the line counts"]) {
    assert.ok(paragraph.includes(words), words);
  }
});

test("HEY-15: the verifier's brief says how to read a ticket's card, and that the read changes nothing", () => {
  const brief = verifierBriefSections(check("A11-179#1", { runner: "agent", line: "The card of an unreviewed run does not read Ready to merge." }), "/d");
  assert.ok(brief.includes("run `atomaut ticket:card <KEY>`"), "the command");
  assert.ok(brief.includes("It is read-only"), "and that it only reads");
});

test("HEY-17: the verifier's brief says how to ask which UI the board serves, and that the read changes nothing", () => {
  const brief = verifierBriefSections(check("A11-202#1", { runner: "agent", line: "The board's `/` is Atomaut after its auto-update." }), "/d");
  const paragraph = brief.slice(brief.indexOf("run `atomaut ticket:ui-served`"));
  assert.ok(brief.includes("run `atomaut ticket:ui-served`"), "the command");
  assert.ok(paragraph.split("\n\n", 1)[0].includes("It is read-only"), "and that it only reads, in the same paragraph");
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


test("HEY-354: the verifier's brief says the board posts its evidence line, that figures asked for on the ticket go in it, and that it still posts nothing", () => {
  const brief = verifierBriefSections(check("HEY-281#1", { runner: "agent", line: "Before and after figures from a live board are on this ticket." }), "/d");
  for (const words of ["When the check closes, the board posts your evidence line on the ticket.",
    "where the line or its `Evidence:` asks for figures or command output on the ticket, take them yourself, put them in that line and judge the check on them",
    "do not fail it because no other comment holds them", "Something you cannot take now, such as a \"before\" figure, is still looked for on the ticket.",
    "A line that checks whether the product or another run posted something is still judged on that post.",
    "You still post nothing yourself.", "open no pull request, post nothing,"]) {
    assert.ok(brief.includes(words), words);
  }
});

const ENTRIES = { kind: "migrated", checks: [
  { id: "A11-294#1", runner: "board", observe: "run-log finished \"lost in a restart\"", pass: "absent", window: "7d", evidence: "the run log, quoted if a run was lost" },
  { id: "A11-225#1", runner: "agent", evidence: "run the command on the host and quote its steps" },
  { id: "A11-233#1", runner: "person", escalation: "legal", evidence: "the person's choice, recorded on the ticket" },
  { id: "A11-186#1", runner: "superseded", reason: "the laptop is not in use, so its onboarding is not run" },
] };

test("A11-302: a migration outcome is read entry by entry under the plan check's own rules, and one bad entry refuses the outcome, naming it", () => {
  const read = migrationOf(ENTRIES);
  assert.ok(Array.isArray(read));
  assert.deepEqual((read as MigrationEntry[]).map((entry) => ("superseded" in entry ? [entry.id, "superseded", entry.superseded] : [entry.id, entry.planned.runner, entry.planned.evidence])), [
    ["A11-294#1", "board", "the run log, quoted if a run was lost"], ["A11-225#1", "agent", "run the command on the host and quote its steps"], ["A11-233#1", "person", "the person's choice, recorded on the ticket"],
    ["A11-186#1", "superseded", "the laptop is not in use, so its onboarding is not run"],
  ]);
  const bad = (entry: Record<string, unknown>) => String(migrationOf({ kind: "migrated", checks: [entry] }));
  assert.match(bad({ id: "A11-1#1", runner: "session", evidence: "x" }), /A11-1#1" has the runner "session", which is no runner/);
  assert.match(bad({ id: "A11-1#1", runner: "Chairman session", evidence: "x" }), /names the chairman's session in its runner/);
  assert.match(bad({ id: "A11-1#1", runner: "agent", evidence: "the Chairman session reads the log" }), /names the chairman's session in its evidence/);
  assert.match(bad({ id: "A11-1#1", runner: "person", evidence: "x" }), /names no escalation item/);
  assert.match(bad({ id: "A11-1#1", runner: "board", evidence: "x" }), /observe spec is missing/);
  assert.match(bad({ id: "A11-1#1", runner: "board", observe: "run-log finished", evidence: "x" }), /needs `Pass: absent \| present`/);
  assert.match(bad({ id: "A11-1#1", runner: "board", observe: "doctor here node", pass: "present", window: "7d" }), /needs its evidence on one line/);
  assert.match(bad({ id: "A11-1#1", runner: "superseded" }), /superseded and its reason is refused/);
  assert.match(bad({ id: "one", runner: "agent", evidence: "x" }), /has no check id such as A11-12#1/);
  assert.match(String(migrationOf({ kind: "migrated", checks: [] })), /lists its checks/);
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

test("A11-302: a check the pass did not answer is given to an agent, keeping what the line says to quote, and never left on the session", () => {
  const file = fileOf(check("A11-1#1"), check("A11-2#1", { evidence: "quote the status line" }), check("A11-3#1", { runner: "agent" }));
  const given = giveToAgent(file, ["A11-1#1", "A11-2#1", "A11-3#1", "A11-9#9"], NOW);
  assert.deepEqual([given.checks["A11-1#1"].runner, given.checks["A11-1#1"].evidence, given.checks["A11-1#1"].migrated], ["agent", "do what the line says and quote what you saw", { from: "session", at: NOW }]);
  assert.equal(given.checks["A11-2#1"].evidence, "quote the status line");
  assert.equal(given.checks["A11-3#1"], file.checks["A11-3#1"]);
});

test("A11-302: the migration brief lists each check with its ticket, age, recorded runner and line, and the four things it may decide", () => {
  const brief = migrationBriefSections([check("A11-294#1", { owner: null, line: "no crash for a week" }), check("A11-225#1", { runner: "person" })], "/state/writer/c2", NOW);
  assert.ok(brief.includes("A verifier run posts nothing: only its one evidence line, of at most 300 characters, reaches the ticket"), "HEY-354: the pass plans agent checks too");
  assert.ok(brief.includes('"runner": "agent", "evidence": "run the command on the host and put the version it prints in your evidence line"'), "HEY-354: and its worked agent example asks for what one line holds");
  for (const words of ["# Migrate 2 After-merge checks", "`A11-294#1` (A11-294, https://linear.app/a11ign/issue/A11-294; listed 10 days ago; recorded runner: session, no owner named)", "> no crash for a week",
    "recorded runner: person, owner: Chairman session", "**`board`**", "**`agent`**", "**`person`**", "**`superseded`**", "run-log <event kind> [<text>]", "doctor <host> <check>", "Write `/state/writer/c2/outcome.json`", "do not supersede a check only because it is old"]) {
    assert.ok(brief.includes(words), words);
  }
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

test("HEY-470: the verifier's brief names an example that only reads and one that needs work", () => {
  const brief = verifierBriefSections(check("A11-1#1", { runner: "agent" }), "/d");
  for (const words of ["\"the doctor on this host shows one version\" only reads", "\"Two recordings of the start page on the new release show no blank frame\", with no recording made yet, needs work", "{ \"kind\": \"needs-work\", \"ticket\": ", "that is `needs-work`", "one of six outcomes"]) assert.ok(brief.includes(words), words);
  assert.ok(!brief.includes("Work other checks already wait on") && !brief.includes("was done by"));
});

test("HEY-470: the brief lists the titles of open work and names the ticket that did this check's work", () => {
  const done = check("A11-1#1", { runner: "agent", work: { title: "Record it", from: "plan", doneBy: "HEY-9" } });
  const brief = verifierBriefSections(done, "/d", ["Capture each reader"]);
  assert.match(brief, /The work this check needed \(Record it\) was done by HEY-9: read that ticket and the result it records first\. A second `needs-work` closes the check failed\./);
  assert.match(brief, /give `needs-work` exactly that title, so they share its ticket:\n\n- Capture each reader\n/);
});

test("HEY-469: a read-again may name what it waits for, and one that is not one refuses the outcome with the shape", () => {
  const outcome = { kind: "read-again", readAgainAt: "2026-12-27T07:00:00Z", evidence: "no release yet" };
  const waitsFor = { pullRequest: "https://github.com/a11ign/control/pull/9", until: "released" };
  assert.deepEqual(verifyOutcomeOf({ ...outcome, waitsFor }), { kind: "read-again", readAgainAt: Date.parse(outcome.readAgainAt), evidence: "no release yet", waitsFor });
  assert.match(String(verifyOutcomeOf({ ...outcome, waitsFor: { pullRequest: "#9" } })), /`waitsFor` is not one: give \{ "pullRequest"/);
  assert.deepEqual(verifyOutcomeOf({ kind: "passed", evidence: "seen", waitsFor: "x" }), { kind: "passed", evidence: "seen" });
});

test("HEY-469: the verifier's brief says how to name the event, and that the latest time still stands", () => {
  const brief = verifierBriefSections({ id: "HEY-33#1", key: "HEY-33", url: null, line: "x", owner: null, runner: "agent", listedAt: 1, state: "open" }, "/d");
  assert.match(brief, /name it too in `waitsFor`/);
  assert.match(brief, /at `readAgainAt` at the latest, so still give it/);
  assert.match(brief, /"waitsFor": \{ "pullRequest": "https:\/\/github\.com\//);
});

test("HEY-491: the verifier's brief says a run by hand is recorded with record_check, and its evidence asks for no raw POST", () => {
  const brief = verifierBriefSections(check("A11-310#1", { runner: "agent" }), "/d");
  assert.ok(brief.includes("A person who runs such a check by hand records it with the board MCP server's `record_check` (`id`, `result`, `evidence`, `confirm: true`), so your evidence never asks for a raw POST; you do not call it yourself."));
});

test("HEY-582: the verifier's brief names the journal search, and that nothing found with exit 3 is cannot-run-here, never passed", () => {
  const brief = verifierBriefSections(check("HEY-535#1", { runner: "agent", line: "No hold in 24 h of agents' journal." }), "/d");
  const paragraph = brief.split("\n").find((line) => line.includes("`atomaut ticket:journal")) ?? "";
  for (const words of ["`atomaut ticket:journal --host=<name> --match=<text> --since=<time>`", "Exit 3", "means the store holds no such line", "cut to 32 characters", "nothing found with exit 3 is cannot-run-here", "never `passed`"]) {
    assert.ok(paragraph.includes(words), words);
  }
});
