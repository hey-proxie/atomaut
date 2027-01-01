/**
 * Nothing here reaches the network: the rows, the effects and the clock are fixtures.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { REPO } from "../project/project-identity.ts";
import { EXIT } from "./close-rows-exit.ts";
import { main } from "./close-rows-for-merged-pr.ts";
import { fileVerifyRow, liveReadingItems, notBeforeFor, verifyMarker } from "./verify-row.ts";
import type { BuildRow, VerifyEffects } from "./verify-row.types.ts";
import { fileVerifyRowsFor, verifyOutcomeLine } from "./verify-row-filing.ts";

const MERGED = "2026-10-09T21:00:00Z";
const CTX = { pr: "#900", mergedAt: MERGED };
const bodyWith = (doneWhen: string) => `## Region\n\nsrc/foo.ts\n\n## Done-when\n\n${doneWhen}\n\n`;
const build = (over: Partial<BuildRow> = {}): BuildRow => ({ number: 4000, title: "Count the worktrees", labels: ["in-progress", "lane:any", "out-of-release", "priority"],
  milestone: "Out of release", parent: 3900, body: bodyWith("1. The tests pass.\n2. The worktree count is read on 2026-10-11 and posted."), ...over });
const LIVE = build();

function recorder(over: Partial<VerifyEffects> = {}) {
  const calls: string[] = [];
  const effects: VerifyEffects = {
    findExisting: () => null,
    create: (plan) => { calls.push(`create ${plan.title}`); return 5000; },
    blockBy: (child, on) => { calls.push(`blockBy ${child} ${on}`); },
    addSubIssue: (child, parent) => { calls.push(`sub ${child} ${parent}`); },
    board: (child) => { calls.push(`board ${child}`); return null; },
    ...over,
  };
  return { calls, effects };
}

test("1. a build row with NO live reading files nothing (the control for the cases below)", () => {
  const { calls, effects } = recorder();
  const outcome = fileVerifyRow(build({ body: bodyWith("1. The tests pass.\n2. The README names the flag.") }), CTX, effects);
  assert.deepEqual(outcome, { kind: "none" });
  assert.deepEqual(calls, []);
  assert.ok(liveReadingItems(LIVE.body, new Date(MERGED)).length > 0, "the population the control is the negative of is not empty");
});

test("2. a live reading files ONE verify row: its Done-when, Not-before, blocked by the build, labels and milestone and epic copied", () => {
  const { calls, effects } = recorder();
  const outcome = fileVerifyRow(LIVE, CTX, effects);
  assert.equal(outcome.kind, "filed");
  assert.deepEqual(calls, ["create Verify Count the worktrees", "blockBy 5000 4000", "sub 5000 3900", "board 5000"]);
  if (outcome.kind !== "filed") return;
  const { plan } = outcome;
  assert.deepEqual(outcome.problems, []);
  assert.deepEqual(plan.labels, ["backlog", "lane:any", "out-of-release"], "claim labels and priority are not carried");
  assert.equal(plan.milestone, "Out of release");
  assert.equal(plan.notBefore, "2026-10-11T00:00:00Z");
  assert.match(plan.body, /## Done-when\n\n1\. The worktree count is read on 2026-10-11 and posted\.\n/);
  assert.doesNotMatch(plan.body, /The tests pass/, "only the live item travels");
  assert.match(plan.body, /\nNot-before: 2026-10-11T00:00:00Z\n/);
  assert.ok(plan.body.includes(verifyMarker(4000)));
});

test("3. a second merge of the same row files no second verify row", () => {
  const { calls, effects } = recorder({ findExisting: () => 5000 });
  assert.deepEqual(fileVerifyRow(LIVE, CTX, effects), { kind: "already", number: 5000 });
  assert.deepEqual(calls, []);
});

test("4. a search that cannot be read files nothing and says so (could not look is not none)", () => {
  const { calls, effects } = recorder({ findExisting: () => { throw new Error("HTTP 502"); } });
  const outcome = fileVerifyRow(LIVE, CTX, effects);
  assert.equal(outcome.kind, "failed");
  assert.match(outcome.kind === "failed" ? outcome.reason : "", /HTTP 502/);
  assert.deepEqual(calls, []);
});

test("5. a failed create is `failed`; a failed link is reported BESIDE the filed row, which keeps its number", () => {
  const broken = recorder({ create: () => { throw new Error("422"); } });
  assert.equal(fileVerifyRow(LIVE, CTX, broken.effects).kind, "failed");
  const linked = recorder({ blockBy: () => { throw new Error("no edge"); }, board: () => "REFUSING to board #5000: no Region" });
  const outcome = fileVerifyRow(LIVE, CTX, linked.effects);
  assert.equal(outcome.kind, "filed");
  if (outcome.kind !== "filed") return;
  assert.equal(outcome.number, 5000);
  assert.deepEqual(outcome.problems, ["blocked-by edge: no edge", "board: REFUSING to board #5000: no Region"]);
  assert.match(verifyOutcomeLine(4000, outcome) ?? "", /FILED .* BUT blocked-by edge: no edge; board: REFUSING/);
});

test("6. a build with no epic adds no sub-issue; a `Not-before:` on the BUILD does not hide its reading", () => {
  const orphan = recorder();
  fileVerifyRow(build({ parent: null }), CTX, orphan.effects);
  assert.ok(orphan.calls.every((call) => !call.startsWith("sub ")));
  const gated = recorder();
  const outcome = fileVerifyRow(build({ body: `${LIVE.body}Not-before: 2026-10-01T00:00:00Z\n` }), CTX, gated.effects);
  assert.equal(outcome.kind, "filed", "the build's own Not-before gates its START, not the reading");
});

test("7. only a `future-time` or `live-check` item is a reading: a seat's act and another row's outcome file nothing", () => {
  for (const item of ["1. ceo approves the wording.", "1. Once #4438 merges the flag is removed.", "1. The chairman must confirm the brief."]) {
    assert.deepEqual(liveReadingItems(bodyWith(item), new Date(MERGED)), [], item);
  }
});

/**
 * The `Not-before:` stamp a bare phrase is placed at, from the merge.
 * @param evidence the phrase the item is placed by
 */
const notBeforeAt = (evidence: string) => notBeforeFor({ text: evidence, kind: "future-time", evidence, rows: [] }, MERGED);

test("8. Not-before is PLACED from the item's words, from the merge; an unplaceable phrase falls back to a day after the merge", () => {
  assert.deepEqual(notBeforeAt("on day 3"), { stamp: "2026-10-12T21:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("in three days"), { stamp: "2026-10-12T21:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("two weeks after"), { stamp: "2026-10-23T21:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("tomorrow"), { stamp: "2026-10-10T21:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("next monday"), { stamp: "2026-10-12T00:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("2026-10-11T19:00Z"), { stamp: "2026-10-11T19:00:00Z", placed: true });
  assert.deepEqual(notBeforeAt("sometime"), { stamp: "2026-10-10T21:00:00Z", placed: false });
});

test("9. fileVerifyRowsFor: files per closed row, names a row it could not file, says NOT CHECKED for one it could not read, and prints nothing for a row with no reading", () => {
  const said: string[] = [];
  const { calls, effects } = recorder();
  const unlive = build({ number: 4001, body: bodyWith("1. Tests pass.") });
  const rows = new Map<number, BuildRow | null>([[4000, LIVE], [4001, unlive], [4002, null]]);
  const lost = fileVerifyRowsFor([4000, 4001, 4002], { prNumber: "900", mergedAt: MERGED }, { read: (n) => rows.get(n) ?? null, effects, say: (line) => { said.push(line); } });
  assert.deepEqual(lost, [], "an unreadable row is said, not failed: most rows name no reading");
  assert.equal(calls.filter((call) => call.startsWith("create")).length, 1);
  assert.equal(said.length, 2);
  assert.match(said[0], /#4000 verify row #5000 FILED \(Not-before 2026-10-11T00:00:00Z\)/);
  assert.match(said[1], /#4002 NOT CHECKED/);
  const search = recorder({ findExisting: () => { throw new Error("HTTP 502"); } });
  assert.deepEqual(fileVerifyRowsFor([4000], { prNumber: "900", mergedAt: MERGED }, { read: () => LIVE, effects: search.effects, say: () => {} }), [4000], "a known live reading that could not be filed IS lost");
});

test("10. the main flow calls it: the close path reads fileVerifyRowsFor and a lost verify row cannot exit DONE", async () => {
  const lost = await closeRunOver(LIVE);
  assert.match(lost.stdout, /CLOSE-ROWS: VERIFY-ROW: #4000 NOT FILED -- .*HTTP 502/);
  assert.match(lost.stderr, /no verify row for 1 closed build row\(s\): #4000/);
  assert.equal(lost.status, EXIT.COULD_NOT_CLOSE);
  assert.equal(lost.state, "CLOSED", "the row itself closed: only its verify row was lost");
  const clean = await closeRunOver(build({ body: bodyWith("1. The tests pass.") }));
  assert.deepEqual([clean.status, clean.state], [EXIT.DONE, "CLOSED"], "control: with no reading to file, the same close is DONE");
});

/**
 * The close command run for a merged pull request that closes `row`, on a fake code host that refuses to file a row.
 * @param row the build row the pull request closes
 */
async function closeRunOver(row: BuildRow) {
  const host = hostClosing(row);
  try {
    substituteCodeHost({ ...host, rows: { ...host.rows, fileRowInMilestone: () => { throw new Error("HTTP 502"); } } });
    return { ...(await closeCommandRun()), state: host.rowsWorld.rows.get(row.number)?.state };
  } finally {
    forgetActivation();
  }
}

function hostClosing(row: BuildRow) {
  const host = createFakeCodeHost();
  const { number, title, body, labels } = row;
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number, { title, body, labels, onBoard: true }));
  host.rowsWorld.pulls.set(900, { number: 900, body: `Closes #${number}`, headRefName: "agent/x-900", labels: [], isDraft: false, armed: false, merged: true, mergedAt: MERGED, createdAt: MERGED, comments: [], closes: [{ number, labels }] });
  return host;
}

function closeCommandRun() {
  const entry = new URL("../commands/close-rows-for-merged-pr-cli.ts", import.meta.url);
  return inProcess(asProgram(entry, ["900"], () => exitCodeOf(main)), { GITHUB_REPOSITORY: REPO });
}

const LIVE_CHECK = build({ number: 4630, title: "Use 1 is live", body: bodyWith("1. The tests pass.\n2. One record per use is quoted on #4627.") });

test("11. a LIVE-CHECK item (a quoted record on a row) files a verify row with its own Done-when, a day after the merge, and says the time was not placed", () => {
  const { calls, effects } = recorder();
  const outcome = fileVerifyRow(LIVE_CHECK, CTX, effects);
  assert.equal(outcome.kind, "filed");
  if (outcome.kind !== "filed") return;
  assert.equal(outcome.plan.item.kind, "live-check");
  assert.equal(outcome.plan.notBefore, "2026-10-10T21:00:00Z");
  assert.match(outcome.plan.body, /## Done-when\n\n1\. One record per use is quoted on #4627\.\n/);
  assert.match(outcome.plan.body, /names no time this could place \(`quoted on #4627`\)/);
  assert.ok(outcome.plan.body.includes(verifyMarker(4630)));
  assert.deepEqual(calls, ["create Verify Use 1 is live", "blockBy 5000 4630", "sub 5000 3900", "board 5000"]);
});

test("12. a build with a future-time AND a live-check item files ONE row carrying both, not readable before the later wait", () => {
  const { effects } = recorder();
  const both = build({ body: bodyWith("1. The tests pass.\n2. The count is read on 2026-10-14 and posted.\n3. One record per use is quoted on #4627.") });
  const outcome = fileVerifyRow(both, CTX, effects);
  assert.equal(outcome.kind, "filed");
  if (outcome.kind !== "filed") return;
  assert.match(outcome.plan.body, /1\. The count is read on 2026-10-14 and posted\.\n2\. One record per use is quoted on #4627\./, "in the order the row wrote them");
  assert.equal(outcome.plan.items.length, 2);
  assert.equal(outcome.plan.notBefore, "2026-10-14T00:00:00Z");
  assert.doesNotMatch(outcome.plan.body, /names no time this could place/, "the latest wait WAS placed");
});

test("13. a build whose only reading-shaped item is a seat's act says it filed none, and why; a plain build says nothing", () => {
  const { calls, effects } = recorder();
  const seat = build({ body: bodyWith("1. The tests pass.\n2. ceo approves the wording.") });
  const outcome = fileVerifyRow(seat, CTX, effects);
  assert.equal(outcome.kind, "none");
  assert.deepEqual(calls, []);
  const line = verifyOutcomeLine(4000, outcome) ?? "";
  assert.match(line, /^VERIFY-ROW: #4000 NONE FILED -- Not taken: "ceo approves the wording\." \(a seat's act: `ceo approves`\) -- no engineer can finish it/);
  const plain = fileVerifyRow(build({ body: bodyWith("1. The tests pass.") }), CTX, effects);
  assert.equal(verifyOutcomeLine(4000, plain), null);
});

test("14. a filed row that left a seat's act behind names it beside the filing", () => {
  const { effects } = recorder();
  const mixed = build({ body: bodyWith("1. One record per use is quoted on #4627.\n2. ceo approves the wording.") });
  const line = verifyOutcomeLine(4000, fileVerifyRow(mixed, CTX, effects)) ?? "";
  assert.match(line, /^VERIFY-ROW: #4000 verify row #5000 FILED .* Not taken: "ceo approves the wording\."/);
});

test("15. this row's OWN Done-when, which only DESCRIBES the verify row and quotes a fixture, files nothing", () => {
  const own = build({ number: 719, body: bodyWith("1. The Acceptance passes and the pull request is merged; a test closes a row through the SWEEP whose Done-when 2 reads "
    + "\"one record per user is quoted on #4627\" and asserts a verify row is created with the marker.\n\nThe live reading is its own verify row, filed beside this one and blocked by it.") });
  const { calls, effects } = recorder();
  assert.deepEqual(fileVerifyRow(own, CTX, effects), { kind: "none" });
  assert.deepEqual(calls, []);
});
