// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `org-retro.ts` calls `gh`, `journalctl` and reads transcripts only inside `readAll`, which every test here replaces with a fixture seam, except the idle-claimed-hours reads (in org-retro-idle-claims.test.ts), which run on the fake code host's rows and pull requests (A11-160, step 8); nothing imported reaches the real one
/**
 * `packages/agent-org/src/org-retro.ts` and its wiring in `work-gate.ts`: the daily retrospective. Once per UTC date the gate hands `ceo` the last 24 hours' numbers, already computed, and `ceo` is ordered to find the class behind each number that worsened.
 *
 * Every expected number is a literal, not taken from the module's constants, so that changing a constant turns the test red.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildReport, ledgerEntries, ledgerStats, idleStats, journalLines, releaseStats, redPrStats, tokenStats, NUMBERS, READINGS_FILE, previousReading, parseReadings, readReadings, undeclaredDirections, verdictFor } from "../../org-retro/journal-stats-and-verdicts.ts";
import { renderReport, retrospectiveDue, retrospectiveOrder, retrospectiveKey, retrospectiveTick, CLASS_FIX_INSTRUCTION, PAUSED_NUMBER_INSTRUCTION, RETRO_DESTINATION, compareReadings, recordReading } from "../../org-retro.ts";
import { mergedStats, RETRO_CAUSE, UNKNOWN, utcDate } from "../../org-retro/retro-window-and-journal-patterns.ts";
import { isBrokenRed, isHeldRed, HOLD_OWN_JOBS } from "../../pulls/red-pr.ts";
import { readLedger as readHandFixLedger, ledgerLine as handFixLine } from "../../failures/hand-fix-ledger.ts";
import { HOLD_RED_JOBS } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { HAND_FIXES_ONE, HOUR_MS, NOW, SKIP_FIXTURE } from "./org-retro-fixture.ts";
import type { ReadingsStateAt, ReportFixture, SourceFile } from "./org-retro.types.ts";

afterEach(() => forgetActivation());

const SINCE = NOW - 24 * HOUR_MS;
const WINDOW = { since: SINCE, until: NOW };
const at = (iso: string) => Date.parse(iso);

const HAND_FIXES_REFUSED = readHandFixLedger({ read: () => { throw new Error("gh: HTTP 403"); }, now: new Date(NOW) });

const row = (when: string, unit: string, message: string) => `${when} agents ${unit}[1]: ${message}`;
const tick = (when: string, lines: string[]) =>
  [row(when, "systemd", "Starting a11ign-work-tick.service - a11ign: ask work-gate whether there is work..."), ...lines.map((line) => row(when, "node", line))].join("\n");
const IDLE_OFFER = (rowNo: number) => `UNDELIVERED engineers/ready-row-unclaimed/${rowNo}: no engineer is idle and allowed to claim (worker-2879=has held #2879)`;

/** Hand-checked: five ticks in the window, one before it. Ticks 2, 3 and 5 carry an idle offer (tick 3 carries TWO, which still count once). */
const JOURNAL = [
  tick("2026-09-30T23:58:00+00:00", [IDLE_OFFER(2824)]),
  tick("2026-10-01T10:00:00+00:00", ["WOKE worker-1 <- engineers/ready-row-unclaimed/1 (STARTED sonnet/high)"]),
  tick("2026-10-01T10:02:00+00:00", [IDLE_OFFER(2824), "RELEASED #1 (worker-1, merged): worktree KEPT at /home/agent/repos/wt-1"]),
  tick("2026-10-01T10:04:00+00:00", [IDLE_OFFER(2824), IDLE_OFFER(2940), "RELEASED #2 (worker-2, gone): worktree KEPT at /x", "UNDELIVERED engineers/pr-checks-failing/9: nowhere"]),
  tick("2026-10-01T10:06:00+00:00", ["SHELVED row #2937: blocked by #2936 -- declared on the row"]),
  tick("2026-10-01T10:08:00+00:00", [IDLE_OFFER(2824), "RELEASED #3 (worker-3, blocked): nothing kept", "RELEASED #4 (worker-4, gone): worktree KEPT at /y"]),
].join("\n");

test("idle minutes: a tick that offered a Ready row nobody could take counts TWO minutes, once however many offers it held", () => {
  const idle = idleStats(journalLines(JOURNAL, WINDOW));
  assert.equal(idle.ticks, 5, "the tick before the window is not in it");
  assert.equal(idle.ticksWithIdleOffer, 3, "ticks 2, 3 and 5; the two offers in one tick are one tick; an UNDELIVERED for another cause is not an idle offer");
  assert.equal(idle.idleMinutes, 6, "3 ticks x 2 minutes -- a literal, so dropping the term or changing the tick goes red");
});

test("claim-stall voidings: only the reasons that are a claim that stopped moving, other releases beside them", () => {
  const releases = releaseStats(journalLines(JOURNAL, WINDOW));
  assert.deepEqual(releases, { voided: 2, byReason: { gone: 2 }, otherReleases: { blocked: 1 } }, "#1 merged is a row finishing, and blocked is a declared wait: neither is a voiding");
});

const ledgerLine = (iso: string, ...fields: string[]) => `${[at(iso), ...fields].join("\t")}\n`;
const LEDGER = [
  ledgerLine("2026-09-30T20:00:00Z", "ceo/org-stalled/40"),
  ledgerLine("2026-10-01T09:00:00Z", "ceo/org-stalled/12"),
  ledgerLine("2026-10-01T15:00:00Z", "ceo/org-stalled/9", "ceo"),
  ledgerLine("2026-10-01T15:30:00Z", "RESET", "ceo/org-stalled/9"),
  ledgerLine("2026-10-01T11:00:00Z", "worker-5/claim-stalled/5", "worker-5"),
  ledgerLine("2026-10-01T12:00:00Z", "ceo/org-health/merge-gap:2026-10-01T10"),
  ledgerLine("2026-10-01T14:00:00Z", "ceo/org-health/merge-gap:2026-10-01T10"),
  ledgerLine("2026-10-01T16:00:00Z", "ceo/org-health/red-age:2026-10-01T15"),
  ledgerLine("2026-10-01T17:00:00Z", "engineers/ready-row-unclaimed/2938", "worker-2938"),
].join("");

test("stalls and org-health offers are read from the ledger's DELIVERIES inside the window, markers and other causes excluded", () => {
  const stats = ledgerStats(ledgerEntries(LEDGER, WINDOW));
  assert.equal(stats.orgStalled, 2, "12 and 9; the 09-30 line is outside, the RESET marker is not a delivery");
  assert.equal(stats.claimStalled, 1);
  assert.deepEqual(stats.healthBySignal, { "merge-gap": 2, "red-age": 1 });
});

const MERGED = [
  { number: 1, createdAt: "2026-10-01T10:00:00Z", mergedAt: "2026-10-01T10:30:00Z" },
  { number: 2, createdAt: "2026-10-01T11:00:00Z", mergedAt: "2026-10-01T12:00:00Z" },
  { number: 3, createdAt: "2026-10-01T12:00:00Z", mergedAt: "2026-10-01T12:10:00Z" },
  { number: 4, createdAt: "2026-09-30T22:00:00Z", mergedAt: "2026-09-30T23:00:00Z" },
];

test("PRs merged and the median open-to-merge: 3 in the window, median of 10, 30 and 60 minutes is 30", () => {
  assert.deepEqual(mergedStats(MERGED, WINDOW), { count: 3, medianMinutes: 30 });
  assert.deepEqual(mergedStats(MERGED.slice(0, 2), WINDOW), { count: 2, medianMinutes: 45 }, "an even count averages the middle two");
  assert.deepEqual(mergedStats([], WINDOW), { count: 0, medianMinutes: null }, "no merge has no median, which is not 0 minutes");
});

const check = (name: string, conclusion: string, completedAt: string) => ({ name, conclusion, completedAt });
const OPEN_PRS = [
  { number: 10, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T22:00:00Z"), check("lint", "FAILURE", "2026-10-01T23:00:00Z")] },
  { number: 11, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T21:00:00Z"), check("ci", "SUCCESS", "2026-10-01T21:30:00Z")] },
  { number: 12, statusCheckRollup: [check("ci", "FAILURE", "2026-10-01T23:30:00Z")] },
  { number: 13, statusCheckRollup: [{ name: "ci", conclusion: "", completedAt: "" }] },
];

test("red-PR age: from the earliest failing check of its NEWEST run per name; median, max and which PR", () => {
  const red = redPrStats(OPEN_PRS, NOW);
  assert.deepEqual(red, { count: 2, medianMinutes: 75, oldest: { number: 10, minutes: 120 }, held: [] }, "(120 + 30) / 2 = 75; #11's re-run passed and #13 is running");
  assert.deepEqual(redPrStats([], NOW), { count: 0, medianMinutes: null, oldest: null, held: [] });
});

const labelled = (labels: string[], checks: ReturnType<typeof check>[]) => ({ number: 2883, labels: labels.map((name) => ({ name })), statusCheckRollup: checks });
const HOLD = "hold:product-manager";
const holdsOwnRed = [check("deliberateRefusals", "FAILURE", "2026-10-01T18:27:00Z"), check("gate", "FAILURE", "2026-10-01T18:30:00Z"), check("ts / run", "SUCCESS", "2026-10-01T18:20:00Z")];

test("isBrokenRed: a hold's own two red jobs are HELD, not red; a real red beside a hold IS red; a red deliberateRefusals with no hold IS red", () => {
  const held = labelled([HOLD], holdsOwnRed);
  assert.equal(isBrokenRed(held), false, "#2883's shape: held, and red only in the hold's own jobs");
  assert.equal(isHeldRed(held), true, "and it is reported as held, not dropped");
  const heldWithRealRed = labelled([HOLD], [...holdsOwnRed, check("ts / run", "FAILURE", "2026-10-01T19:00:00Z")]);
  assert.equal(isBrokenRed(heldWithRealRed), true, "the hold does not hide a real failure (the newest `ts / run` is the red one)");
  assert.equal(isHeldRed(heldWithRealRed), false, "a PR is on one line or the other, never both");
  const raceNotHold = labelled(["session:worker-1"], [check("deliberateRefusals", "FAILURE", "2026-10-01T19:00:00Z"), check("gate", "FAILURE", "2026-10-01T19:01:00Z")]);
  assert.equal(isBrokenRed(raceNotHold), true, "a head-vs-tip race (#294) fails the same job with no hold, and that is broken");
  assert.equal(isHeldRed(raceNotHold), false);
  const heldGreen = labelled([HOLD], [check("ts / run", "SUCCESS", "2026-10-01T19:00:00Z")]);
  assert.equal(isBrokenRed(heldGreen), false, "a held PR that is green is neither");
  assert.equal(isHeldRed(heldGreen), false, "...so the held line is for held RED PRs");
});

test("the hold's two jobs are the jobs ci.yml defines, and the same two the gate's own exemption uses", { skip: SKIP_FIXTURE }, () => {
  const ci = readFileSync(join(HOME_CHECKOUT, ".github/workflows/ci.yml"), "utf8");
  assert.deepEqual([...HOLD_OWN_JOBS], [...HOLD_RED_JOBS], "red-pr.ts is a leaf and cannot import pr-orders.ts, so the copy is pinned here");
  for (const job of HOLD_OWN_JOBS) assert.match(ci, new RegExp(String.raw`\n {2}${job}:\n`), `${job} is a job in ci.yml`);
  const from = ci.indexOf("\n  deliberateRefusals:\n");
  const next = ci.slice(from + 1).search(/\n {2}[\w-]+:\n/);
  assert.match(ci.slice(from, from + 1 + next), /merge-guard\.(mjs|ts) --ci-gate/, "the job that runs the hold refusal is deliberateRefusals");
});

test("redPrStats counts the broken and LISTS the held, with who holds it; the report prints both lines", () => {
  const prs = [{ ...labelled([HOLD], holdsOwnRed), number: 2883 }, { ...OPEN_PRS[2], labels: [] }];
  const red = redPrStats(prs, NOW)!;
  assert.equal(red.count, 1, "#12 is red and unheld; #2883 is held");
  assert.deepEqual(red.held, [{ number: 2883, holders: [HOLD], minutes: 333 }], "red since 18:27 = 5h33m = 333 min, from the hold's own earliest failure");
  const text = renderReport(buildReport({ merged: MERGED, openPrs: prs, journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(text, /Red PRs now: 1; age median 30m, max 30m \(#12\)/);
  assert.match(text, /Red PRs held on purpose \(not counted above\): 1: #2883 \(hold:product-manager, red 5h33m\)/);
  const heldOnly = renderReport(buildReport({ merged: MERGED, openPrs: [prs[0]], journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(heldOnly, /Red PRs now: 0\n/, "a held PR alone is a real zero of broken PRs");
  assert.match(heldOnly, /held on purpose[^\n]*#2883/);
});

test("the hand-fix line is the ledger's own: one human-authored change prints 1, a refused read prints UNKNOWN and never 0", () => {
  const counted = renderReport(buildReport({ merged: MERGED, openPrs: [], journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(counted, /^- HAND FIXES \(last 14d, target 0\): 1 \(1 derived, 0 declared, 0 both\) of 1 changes, 1 of them PRs a human account authored/m);
  assert.doesNotMatch(counted, /ledger absent/, "the line the report printed on every day until #2954");
  const refused = renderReport(buildReport({ merged: MERGED, openPrs: [], journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_REFUSED }, NOW));
  assert.match(refused, /^- HAND FIXES \(last 14d, target 0\): UNKNOWN -- the read was refused \(gh: HTTP 403\)\. This is not zero\./m);
  assert.ok(refused.includes(`- ${handFixLine(HAND_FIXES_REFUSED)}`));
  assert.doesNotMatch(refused, /HAND FIXES[^\n]*: 0\b/);
});

const ATOMAUT_SRC = new URL("../../", import.meta.url);
/** The scan's own subject: it reads files and is not the writer it looks for. Excluded in CODE, here, and not by an entry in a list it also matches. */
const SELF = "org-retro.ts";
const WRITE_CALL = /\b(writeFileSync|appendFileSync|renameSync)\(/;

/**
 * Every `${stateDir}/<name>` (or `${dir}/<name>`) a source reads. It cannot see a file joined from a variable, such as `join(stateDir, READINGS_FILE)`: the round trip in a test is what proves that one is written.
 * @param source the text of one source file
 */
function stateFilesRead(source: string): string[] {
  return [...new Set(blankComments(source).matchAll(/\$\{\w+\}\/([a-z][\w.-]*)/g).map((m) => m[1]))];
}

/** Every source file of agent-org, except this scan and the tests. */
function sourceFiles(): SourceFile[] {
  return readdirSync(ATOMAUT_SRC, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(mjs|ts)$/.test(entry.name) && !entry.name.includes(".test.") && entry.name !== SELF)
    .map((entry) => ({ name: entry.name, text: readFileSync(join(entry.parentPath, entry.name), "utf8") }));
}

/**
 * The names with no writer: no other source file names the file in code AND calls a write function. Comments are blanked, so a name that survives only in a header is no writer.
 * @param names the file names read from the state directory
 * @param writers the other source files, with their text
 */
function readButNeverWritten(names: string[], writers: SourceFile[]): string[] {
  return names.filter((name) => writers.every((w) => !(blankComments(w.text).includes(name) && WRITE_CALL.test(blankComments(w.text)))));
}

test("every file org-retro.ts reads from the state directory is written by some module in agent-org (#2954)", () => {
  const source = readFileSync(new URL(SELF, ATOMAUT_SRC), "utf8");
  const writers = sourceFiles();
  const read = stateFilesRead(source);
  assert.ok(read.includes("wake-ledger"), "POSITIVE CONTROL: the scan finds the wake ledger, so the population is not empty");
  assert.deepEqual(readButNeverWritten(["wake-ledger"], writers), [], "POSITIVE CONTROL: and the writer search finds wake.ts writing it");
  assert.deepEqual(readButNeverWritten(read, writers), [], `read from the state directory and never written: ${readButNeverWritten(read, writers).join(", ")}`);
});

test("the scan notices the fault it exists for, and stops complaining when it is remedied", () => {
  const source = readFileSync(new URL(SELF, ATOMAUT_SRC), "utf8");
  const writers = sourceFiles();
  const restored = `${source}\nconst x = readText(\`\${stateDir}/hand-fix-ledger\`);\n`;
  assert.deepEqual(readButNeverWritten(stateFilesRead(restored), writers), ["hand-fix-ledger"], "the read #2954 removed, restored, goes red");
  const written = [...writers, { name: "fixture.mjs", text: 'appendFileSync(`${dir}/hand-fix-ledger`, "x");' }];
  assert.deepEqual(readButNeverWritten(stateFilesRead(restored), written), [], "a writer for it, and the scan stops complaining");
  const commentOnly = [...writers, { name: "fixture.mjs", text: '// hand-fix-ledger\nwriteFileSync(other, "x");' }];
  assert.deepEqual(readButNeverWritten(stateFilesRead(restored), commentOnly), ["hand-fix-ledger"], "a name only in a comment is not a writer");
});

const TURNS = [
  { at: at("2026-10-01T10:00:00Z"), fresh: 100, cacheRead: 900, cacheWrite: 0, output: 50, thinking: 0 },
  { at: at("2026-10-01T11:00:00Z"), fresh: 10, cacheRead: 0, cacheWrite: 20, output: 5, thinking: 15 },
  { at: at("2026-09-30T11:00:00Z"), fresh: 1_000_000, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 },
];

test("tokens: every token the model handled in the window, cache reads included, per merged PR", () => {
  assert.deepEqual(tokenStats(TURNS, WINDOW), { turns: 2, total: 1100 });
  const report = buildReport({ merged: MERGED, openPrs: OPEN_PRS, journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW);
  assert.match(renderReport(report), /Tokens per merged PR: 367 \(1,100 tokens over 2 turns/, "1,100 / 3 merged = 366.67");
});

test("the report computes each number from the fixture window with its hand-checked answer", () => {
  const text = renderReport(buildReport({ merged: MERGED, openPrs: OPEN_PRS, journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(text, /PRs merged: 3; median open-to-merge 30m/);
  assert.match(text, /Idle minutes while a claimable row existed: 6 \(3 of 5 ticks/);
  assert.match(text, /Stalls \(org-stalled wakes\): 2; claim-stalled wakes: 1/);
  assert.match(text, /voidings .*: 2 \(gone x2\); other releases, not voidings: blocked x1/);
  assert.match(text, /org-health offers by signal: merge-gap x2, red-age x1/);
  assert.match(text, /Red PRs now: 2; age median 1h15m, max 2h00m \(#10\)/);
  assert.ok(text.includes(`- ${handFixLine(HAND_FIXES_ONE)}`), "the hand-fix line is the ledger's own line, verbatim (the next test pins what it says)");
  assert.doesNotMatch(text, /STALL: no PR merged/, "three merged is not a stall");
});

test("an unreadable source prints `unknown`, never 0 -- and never a stall", () => {
  const text = renderReport(buildReport({ merged: null, openPrs: null, journal: null, ledger: null, turns: null, handFixes: null }, NOW));
  for (const label of ["PRs merged", "Idle minutes while a claimable row existed", String.raw`Stalls \(org-stalled wakes\)`, "voidings", "org-health offers by signal",
    "Red PRs now", "Tokens per merged PR", "HAND FIXES"]) {
    assert.match(text, new RegExp(String.raw`${label}[^\n]*: ${UNKNOWN}`, "i"), `${label} must read unknown`);
  }
  assert.doesNotMatch(text, /STALL/, "an unreadable merged list is not a window with no merges");
  assert.doesNotMatch(text, /: 0\b/, "no refused read may print as a zero");
});

test("zero merges with a PR list that READ fine, and zero tokens-per-PR, never divides by zero", () => {
  const text = renderReport(buildReport({ merged: [], openPrs: [], journal: JOURNAL, ledger: LEDGER, turns: TURNS, handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(text, /Tokens per merged PR: n\/a, no PR merged/);
  assert.match(text, /Red PRs now: 0/, "a list that read and holds no red PR is a real zero");
});

test("POSITIVE CONTROL: the 2026-10-01 window (zero merges, #2824 refused for 211 ticks) reports a stall and a non-zero idle-minute figure", () => {
  const TICKS = 211;
  const ticks = Array.from({ length: TICKS }, (_, i) =>
    tick(`2026-10-01T${String(Math.floor((i * 2) / 60)).padStart(2, "0")}:${String((i * 2) % 60).padStart(2, "0")}:00+00:00`,
      ["UNDELIVERED engineers/ready-row-unclaimed/2824: --worktree=../wt-2824 ALREADY EXISTS, stamped by `worker-2824`"]));
  const text = renderReport(buildReport({ merged: [], openPrs: [], journal: ticks.join("\n"), ledger: "", turns: [], handFixes: HAND_FIXES_ONE }, NOW));
  assert.match(text, /PRs merged: 0/);
  assert.match(text, /STALL: no PR merged in the window; a claimable row waited 422 idle minutes through it/, "211 ticks x 2 minutes");
  assert.match(text, /Idle minutes while a claimable row existed: 422 \(211 of 211 ticks/);
});

const OFFER_NOW = at("2026-10-02T01:00:00Z");
const LATER_SAME_DATE = at("2026-10-02T17:30:00Z");
const NEXT_DATE = at("2026-10-03T00:05:00Z");
const fixtureRead = () => ({ merged: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: HAND_FIXES_ONE, readings: parseReadings("") });

test("the order is keyed on the UTC DATE: one key for the whole day, a new one at the next midnight", () => {
  assert.equal(retrospectiveKey("2026-10-02"), "ceo/org-retrospective/2026-10-02");
  assert.equal(utcDate(OFFER_NOW), utcDate(LATER_SAME_DATE), "01:00 and 17:30 are one date");
  assert.notEqual(utcDate(LATER_SAME_DATE), utcDate(NEXT_DATE));
  const first = retrospectiveOrder(utcDate(OFFER_NOW), "report");
  const later = retrospectiveOrder(utcDate(LATER_SAME_DATE), "report");
  assert.equal(first.causeKey, later.causeKey, "a key on the HOUR would offer it 24 times a day");
  assert.equal(first.discriminator, "2026-10-02");
  assert.equal(first.session, "ceo");
  assert.equal(first.cause, RETRO_CAUSE);
});

test("due once per UTC date: owed until the ledger records its delivery, then not again that date, and owed again the next date", () => {
  const delivered = ledgerLine("2026-10-02T01:00:03Z", "ceo/org-retrospective/2026-10-02", "ceo");
  assert.equal(retrospectiveDue(OFFER_NOW, ""), "2026-10-02", "an empty ledger: owed");
  assert.equal(retrospectiveDue(OFFER_NOW, delivered), null, "delivered this date");
  assert.equal(retrospectiveDue(LATER_SAME_DATE, delivered), null, "16 hours later, SAME date: not twice in one date");
  assert.equal(retrospectiveDue(NEXT_DATE, delivered), "2026-10-03", "the next UTC date is a new day");
  assert.equal(retrospectiveDue(OFFER_NOW, ledgerLine("2026-10-02T01:00:03Z", "RESET", "ceo/org-retrospective/2026-10-02")), "2026-10-02",
    "a RESET marker is not a delivery");
  assert.equal(retrospectiveDue(OFFER_NOW, null), null, "a ledger that cannot be read is CANNOT TELL, not 'not yet': offering blind would repeat it every tick");
});

test("the gate's tick offers once per date through the ledger: the same date later is quiet, the next date offers again", () => {
  const offered = retrospectiveTickWith(OFFER_NOW, "");
  assert.equal(offered.length, 1);
  assert.equal(offered[0].causeKey, "ceo/org-retrospective/2026-10-02");
  const ledgerAfter = ledgerLine("2026-10-02T01:00:03Z", offered[0].causeKey, "ceo");
  assert.equal(retrospectiveTickWith(LATER_SAME_DATE, ledgerAfter).length, 0, "same UTC date, delivered: not twice");
  assert.equal(retrospectiveTickWith(NEXT_DATE, ledgerAfter).length, 1, "next UTC date: offered again");
  assert.equal(retrospectiveTickWith(LATER_SAME_DATE, "").length, 1, "an offer the wake could not deliver is offered again, not lost");
});

function retrospectiveTickWith(now: number, ledger: string) {
  return retrospectiveTick({ now, stateDir: "/nonexistent", read: fixtureRead, log: () => undefined, readLedger: () => ledger, readUntiered: () => null });
}

test("a report that throws offers nothing and says so on stderr, rather than stopping the orders behind it", () => {
  const said: string[] = [];
  const orders = retrospectiveTick({ now: OFFER_NOW, stateDir: "/nonexistent", read: () => { throw new Error("boom\nsecond line"); }, log: (line) => { said.push(line); }, readLedger: () => "", readUntiered: () => null });
  assert.deepEqual(orders, []);
  assert.match(said.join(""), /org-retro: could not build today's retrospective \(boom\) -- no org-retrospective order this tick\./);
});

test("the prompt carries the numbers, the class-fix instruction and the #928 destination", () => {
  const order = retrospectiveOrder("2026-10-02", "THE NUMBERS");
  assert.match(order.prompt, /THE NUMBERS/);
  assert.ok(order.prompt.includes(CLASS_FIX_INSTRUCTION), "the class-fix instruction, verbatim");
  assert.match(order.prompt, /Acceptance is a test that covers the class and not the instance/);
  assert.match(order.prompt, /positive control/);
  assert.ok(order.prompt.includes(RETRO_DESTINATION) && RETRO_DESTINATION === "#928", "the reading and the filed rows are posted on #928");
  assert.match(order.prompt, /nothing tripped/, "a quiet day is posted with its numbers, never silence");
});

test("the prompt names the paused line after the class-fix instruction: a paused number is not a class to file a row for", () => {
  const order = retrospectiveOrder("2026-10-02", "THE NUMBERS");
  assert.ok(order.prompt.includes(PAUSED_NUMBER_INSTRUCTION), "the paused-number instruction, verbatim");
  assert.ok(order.prompt.indexOf(PAUSED_NUMBER_INSTRUCTION) > order.prompt.indexOf(CLASS_FIX_INSTRUCTION), "appended after the class-fix instruction");
  assert.match(PAUSED_NUMBER_INSTRUCTION, /^A number marked `paused` is not a class to file a row for/);
});

/** The hand-checked yesterday: `ceo`'s 2026-10-02 retrospective numbers, every one a literal. */
const YESTERDAY = { date: "2026-10-01", numbers: { prsMerged: 46, medianOpenToMergeMinutes: 37, idleMinutes: 470, orgStalledWakes: 1, claimStalledWakes: 4, claimStallVoidings: 4,
  orgHealthOffers: 0, redPrs: 1, tokensPerMergedPr: 10_393_972, handFixes: 0 } };
const readingsText = (...entries: object[]) => entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const yesterday = (numbers: object) => parseReadings(readingsText({ date: "2026-10-01", numbers: { ...YESTERDAY.numbers, ...numbers } }));

function assertUnreadableVerdicts(why: string, readings: ReturnType<typeof parseReadings> | undefined, verdict: string) {
  const text = renderReport(reportWith({ idleTicks: 5, merged: 3, readings }));
  const verdicts = text.split("\nAgainst ", 2)[1].split("\n").filter((line) => line.startsWith("- "));
  assert.equal(verdicts.length, NUMBERS.length, why);
  for (const verdictLine of verdicts) assert.match(verdictLine, new RegExp(String.raw`: (${verdict}|unknown) \(now`), `${why}: ${verdictLine}`);
  assert.doesNotMatch(text.split("\nAgainst ", 2)[1], /: same|delta/, `${why}: never same, never a delta`);
}

/**
 * `idleTicks` ticks that each offered a Ready row nobody could take, so idle minutes are `2 * idleTicks` (the literal tick length), and `merged` PRs merged inside the window.
 * @param given the counts and the readings the fixture report is built from
 * @param given.idleTicks how many ticks offered an idle row
 * @param given.merged how many pull requests merged in the window
 * @param given.readings the parsed readings file, undefined when no read was made
 */
function reportWith({ idleTicks, merged, readings }: ReportFixture) {
  const journal = Array.from({ length: idleTicks }, (_, i) => tick(`${new Date(SINCE + (i + 1) * 60_000).toISOString().slice(0, 19)}+00:00`, [IDLE_OFFER(2824)])).join("\n");
  const prs = Array.from({ length: merged }, (_, i) => ({ number: i + 1, createdAt: "2026-10-01T10:00:00Z", mergedAt: "2026-10-01T10:30:00Z" }));
  return buildReport({ merged: prs, openPrs: [], journal, ledger: "", turns: [], handFixes: HAND_FIXES_ONE, readings }, NOW);
}

test("POPULATION FROM THE REPORT: every number it carries has a declared direction, and a number it carries with none is a defect, printed as one", () => {
  const report = reportWith({ idleTicks: 5, merged: 3, readings: parseReadings(readingsText(YESTERDAY)) });
  const ids = Object.keys(report.numbers);
  const EIGHT = ["prsMerged", "medianOpenToMergeMinutes", "idleMinutes", "orgStalledWakes", "claimStalledWakes", "claimStallVoidings", "redPrs", "tokensPerMergedPr"];
  assert.deepEqual(EIGHT.filter((id) => !ids.includes(id)), [], "POSITIVE CONTROL: the report carries the eight numbers the 2026-10-02 reading named, so the population is not empty");
  assert.deepEqual(undeclaredDirections(report.numbers), [], "every number the report carries is in the direction table");
  for (const id of ids) assert.match(NUMBERS.find((n) => n.id === id)?.better ?? "", /^(lower|higher)$/, `${id} declares which way is better`);
  assert.deepEqual(NUMBERS.map((n) => n.id).filter((id) => !ids.includes(id)), [], "and no table entry is dead: each one is a number the report carries");
  const printed = renderReport(report).split("\nAgainst ", 2)[1].split("\n").filter((line) => line.startsWith("- "));
  assert.equal(printed.length, ids.length, "one verdict line per number the report carries");
  for (const { label } of NUMBERS) assert.ok(printed.some((line) => line.startsWith(`- ${label}: `)), `${label} is printed with a verdict`);

  const extra = { ...report, numbers: { ...report.numbers, queueDepth: 3 } };
  assert.deepEqual(undeclaredDirections(extra.numbers), ["queueDepth"], "a fixture report with one more number, and no direction for it, goes red");
  assert.match(renderReport(extra), /^- queueDepth: NO DIRECTION DECLARED -- a defect/m, "and the report says so rather than defaulting to a verdict");
});

test("verdicts on a pair of consecutive days: idle 470 -> 100 is better, 100 -> 470 is worse, PRs merged 46 -> 10 is worse, 10 -> 46 is better", () => {
  const better = renderReport(reportWith({ idleTicks: 50, merged: 46, readings: yesterday({}) }));
  assert.match(better, /^- Idle minutes while a claimable row existed: better \(now 100, previous 470 on 2026-10-01, delta -370\)/m, "470 -> 100");
  assert.match(better, /^- PRs merged: same \(now 46, previous 46 on 2026-10-01, delta 0\)/m, "46 -> 46 is same");
  const worse = renderReport(reportWith({ idleTicks: 235, merged: 10, readings: yesterday({ idleMinutes: 100 }) }));
  assert.match(worse, /^- Idle minutes while a claimable row existed: worse \(now 470, previous 100 on 2026-10-01, delta \+370\)/m, "100 -> 470");
  assert.match(worse, /^- PRs merged: worse \(now 10, previous 46 on 2026-10-01, delta -36\)/m, "46 -> 10: HIGHER is better for merges");
  const recovered = renderReport(reportWith({ idleTicks: 235, merged: 46, readings: yesterday({ prsMerged: 10 }) }));
  assert.match(recovered, /^- PRs merged: better \(now 46, previous 10/m, "10 -> 46");
});

test("verdictFor is decided by the declared direction alone: the same pair reads the opposite way for the opposite direction", () => {
  const previous = { status: "read", numbers: { x: 5 } };
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 3 }), "better");
  assert.equal(verdictFor({ better: "higher", previous, id: "x", current: 3 }), "worse");
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 5 }), "same");
  assert.equal(verdictFor({ better: "lower", previous, id: "x", current: 0 }), "better", "a real zero is a number");
});

test("no previous line, or a readings file that cannot be read, prints `no baseline` / `unknown`: never `same`, never a delta against 0", () => {
  const directory = temporaryDirectory("org-retro-");
  const unreadable = [
    ["an absent file is a first day", readReadings(join(directory, "absent.jsonl")), "no baseline"],
    ["an empty file is a first day", parseReadings(""), "no baseline"],
    ["a file holding no line that reads", parseReadings("not json\n{\"date\":1}\n"), "unknown"],
    ["a path the disk will not read as a file", readReadings(directory), "unknown"],
    ["no read made at all", undefined, "unknown"],
    ["only TODAY's own line (the offer repeating): today is not its own baseline", parseReadings(readingsText({ date: "2026-10-02", numbers: YESTERDAY.numbers })), "no baseline"],
  ] as const;
  for (const [why, readings, verdict] of unreadable) assertUnreadableVerdicts(why, readings, verdict);
  const partial = previousReading(parseReadings(readingsText({ date: "2026-10-01", numbers: { prsMerged: null } })), "2026-10-02");
  assert.equal(compareReadings({ prsMerged: 3 }, partial)[0].verdict, "no baseline", "a previous number that was itself unknown is no baseline");
  const knownYesterday = previousReading(parseReadings(readingsText(YESTERDAY)), "2026-10-02");
  assert.equal(compareReadings({ prsMerged: null }, knownYesterday)[0].verdict, "unknown", "a number unknown now is unknown, not 0");
});

test("the baseline is the latest line BEFORE today, however old, and a corrupt line does not hide the good ones", () => {
  const text = readingsText({ date: "2026-09-28", numbers: { prsMerged: 1 } }, { date: "2026-09-30", numbers: { prsMerged: 2 } }) + "garbage\n" + readingsText({ date: "2026-10-02", numbers: { prsMerged: 9 } });
  const previous = previousReading(parseReadings(text), "2026-10-02");
  assert.deepEqual(previous, { status: "read", date: "2026-09-30", numbers: { prsMerged: 2 } });
});

test("delivering the offer appends exactly one line per UTC date, and a manual run appends none", () => {
  const directory = temporaryDirectory("org-retro-");
  const path = join(directory, READINGS_FILE);
  const read = ({ now, stateDir }: ReadingsStateAt) => ({ ...fixtureRead(), readings: readReadings(join(stateDir, READINGS_FILE)), now });
  const tickAt = (now: number) => retrospectiveTick({ now, stateDir: directory, read: read as never, log: () => undefined, readLedger: () => "", readUntiered: () => null });
  const lines = () => readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  assert.equal(tickAt(OFFER_NOW).length, 1);
  assert.equal(lines().length, 1, "the first offer of the date writes one line");
  const first = JSON.parse(lines()[0]);
  assert.deepEqual(Object.keys(first), ["date", "numbers"]);
  assert.equal(first.date, "2026-10-02");
  assert.equal(tickAt(LATER_SAME_DATE).length, 1, "the offer repeats until the ledger shows it delivered");
  assert.equal(lines().length, 1, "and the same date does not write a second line");
  assert.equal(tickAt(NEXT_DATE).length, 1);
  assert.deepEqual(lines().map((line) => JSON.parse(line).date), ["2026-10-02", "2026-10-03"], "the next UTC date writes its own");
  assert.match(retrospectiveTick({ now: NEXT_DATE, stateDir: directory, read: read as never, log: () => undefined, readLedger: () => "", readUntiered: () => null })[0].prompt, /Against the previous reading, 2026-10-02:/,
    "and the order the model reads carries the comparison with the line just written");
  assert.equal(readReadings(path).entries.length, 2);
  assert.equal(recordReading({ stateDir: directory, date: "2026-10-03", numbers: {} }), "already recorded");
  const blocked = temporaryDirectory("org-retro-");
  mkdirSync(join(blocked, READINGS_FILE));
  assert.equal(recordReading({ stateDir: blocked, date: "2026-10-09", numbers: {} }), "not recorded");
});

test("a readings file with no line that parses is left as it is, not appended to (#2985)", () => {
  const directory = temporaryDirectory("org-retro-");
  const path = join(directory, READINGS_FILE);
  writeFileSync(path, "not json\n");
  assert.equal(recordReading({ stateDir: directory, date: "2026-10-09", numbers: { prsMerged: 1 } }), "not recorded");
  assert.equal(readFileSync(path, "utf8"), "not json\n", "the corruption is not masked by a valid line beside it");
  assert.equal(readReadings(path).status, "unreadable", "so the next report still says unknown, never a baseline built on the line we wrote");
  writeFileSync(path, `not json\n${JSON.stringify({ date: "2026-10-01", numbers: { prsMerged: 5 } })}\n`);
  assert.equal(recordReading({ stateDir: directory, date: "2026-10-09", numbers: { prsMerged: 1 } }), "recorded");
});

test("a failing write does not stop the offer, and says so", () => {
  const said: string[] = [];
  const orders = retrospectiveTick({ now: OFFER_NOW, stateDir: "/nonexistent", read: fixtureRead as never, log: (line) => { said.push(line); }, readLedger: () => "", readUntiered: () => null,
    record: () => { throw new Error("ENOSPC: no space left\nsecond line"); } });
  assert.equal(orders.length, 1, "the order still goes out");
  assert.match(said.join(""), /today's reading was not recorded \(ENOSPC: no space left\)/);
});

test("a readings file that could not be read does not stop the offer, and says so (twin: the failing write above)", () => {
  const said: string[] = [];
  const orders = retrospectiveTick({ now: OFFER_NOW, stateDir: "/nonexistent", read: fixtureRead as never, log: (line) => { said.push(line); }, readLedger: () => "", readUntiered: () => null,
    record: () => "not recorded" });
  assert.equal(orders.length, 1, "the order still goes out");
  assert.match(said.join(""), /could not be read, so today's reading was not recorded\.\n/);
  assert.doesNotMatch(said.join(""), /today's reading was not recorded \(/, "nothing was thrown, so no error is named");
});

test("a manual run of the CLI reads the previous line and writes nothing", () => {
  const home = temporaryDirectory("org-retro-home-");
  const stateDirectory = join(home, ".cache", "atomaut");
  mkdirSync(stateDirectory, { recursive: true });
  const path = join(stateDirectory, READINGS_FILE);
  writeFileSync(path, readingsText(YESTERDAY));
  const out = execFileSync(process.execPath, [new URL("../../commands/org-retro-cli.ts", import.meta.url).pathname, "--now=2026-10-02T00:00:00Z"],
    { encoding: "utf8", env: { HOME: home, PATH: "", ATOMAUT_HOST: hostFileWithoutStateDirectory() } });
  assert.match(out, /Against the previous reading, 2026-10-01:/, "it compared against the line");
  assert.equal(readFileSync(path, "utf8"), readingsText(YESTERDAY), "and wrote nothing");
  assert.deepEqual(readdirSync(stateDirectory), [READINGS_FILE], "not even another file");
});

