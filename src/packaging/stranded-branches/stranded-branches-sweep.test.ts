/**
 * The sweep that closes stale open pull requests, and the decisions behind it: the lifetime line, drafts, the `blocked` label, the train, the closure comment, the recorded fixture, and the exit codes of `--close`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { forgetActivation } from "../../plugins/active.ts";
import { main as strandedMain } from "../../worktree/stranded-branches.ts";
import { EXIT } from "../../worktree/stranded-branches/exit-codes.ts";
import { sweepPullRequests } from "../../worktree/stranded-branches/lifetime-sweep.ts";
import { decideForPR, prForDecision, staleClosureComment } from "../../worktree/stranded-branches/sweep-decision.ts";
import { resetHost, seedStale, SWEEP_NOW, world } from "./stranded-branches-fixture.ts";
import type { ClassifiableRow, CloseAttempt, FixturePullRow, SourcedRow } from "./stranded-branches-sweep.types.ts";

beforeEach(resetHost);
afterEach(() => forgetActivation());

const SCRIPT = fileURLToPath(new URL("../../worktree/stranded-branches/exit-codes.ts", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("../fixtures/open-prs-lifetime.json", import.meta.url));

test("THE BOUNDARY: 3h59m is spared and 4h01m is closed — the row's own mutation", () => {
  const spared = decideForPR({ number: 1, ageHours: 3 + 59 / 60 }, { maxAgeHours: 4 });
  const closed = decideForPR({ number: 2, ageHours: 4 + 1 / 60 }, { maxAgeHours: 4 });
  assert.equal(spared.action, "keep");
  assert.equal(closed.action, "close");
  assert.match(spared.why, /3h59m/);
  assert.match(closed.why, /4h01m/);
});

test("A DRAFT IS NEVER CLOSED BY THE CLOCK — it was never offered for merge", () => {
  const decision = decideForPR({ number: 3, ageHours: 30, isDraft: true }, { maxAgeHours: 4 });
  assert.equal(decision.action, "keep");
  assert.match(decision.why, /draft/);
});

test("`blocked` OUTRANKS THE CLOCK — a person refused it, and a sweep does not overrule a person", () => {
  const decision = decideForPR({ number: 4, ageHours: 30, labels: ["blocked"] }, { maxAgeHours: 4 });
  assert.equal(decision.action, "keep", "the auto-arm sweep already skips `blocked` for this reason; a sweep "
    + "that closes must honour it at least as strictly as one that merely arms");
});

test("GREEN AND BEHIND IS THE TRAIN'S, waiting its turn — B3's interaction, decided here", () => {
  const queued = decideForPR({ number: 5, ageHours: 9, checksGreen: true, behind: 12 }, { maxAgeHours: 4 });
  assert.equal(queued.action, "keep");
  assert.match(queued.why, /waiting its turn/);
  const abandoned = decideForPR({ number: 6, ageHours: 9, checksGreen: false, behind: 12 }, { maxAgeHours: 4 });
  assert.equal(abandoned.action, "close");
});

test("THE CLOSURE COMMENT SAYS STALE, NAMES THE BRANCH, AND SAYS IT IS KEPT", () => {
  const comment = staleClosureComment({ number: 7, headRefName: "agent/example-row" }, "9h00m old");
  assert.match(comment, /STALE by the lifetime sweep, not rejected/);
  assert.match(comment, /agent\/example-row/, "the comment must name the branch somebody has to rebuild from");
  assert.match(comment, /is kept/);
  assert.doesNotMatch(comment, /reject(ed|ing) (this|the) work/i);
});

test("THE SWEEP IS DRY BY DEFAULT — closing is a thing somebody types", () => {
  seedStale([9]);
  const closing = sweepPullRequests({ now: SWEEP_NOW });
  assert.equal(closing.length, 1, "a 10h-old PR nothing is waiting on is past the line");
  assert.deepEqual(world().calls, [], "dry by default: one listing, and no close and no comment");
  assert.equal(world().pulls.get(9)?.closedAt ?? null, null, "nothing may be closed without --close");
  assert.deepEqual(world().pulls.get(9)?.comments, []);
});

test("WITH --close IT COMMENTS FIRST, CLOSES SECOND, AND LEAVES THE BRANCH TO THE PLUGIN'S `pr close` (no --delete-branch: plugins/github/rows/pullwork-rows.test.ts)", () => {
  seedStale([9]);
  sweepPullRequests({ now: SWEEP_NOW, close: true });
  assert.deepEqual(world().calls, ["commentOnCheckoutPull #9", "closeCheckoutPull #9"],
    "the comment must land BEFORE the close, or a reader finds a closed PR with no explanation");
  const stale = prForDecision({ number: 9, headRefName: "agent/old-9", createdAt: "2026-09-08T00:00:00Z", isDraft: false, labels: [], mergeStateStatus: "DIRTY" }, SWEEP_NOW);
  assert.deepEqual(world().pulls.get(9)?.comments, [staleClosureComment(stale, decideForPR(stale, { maxAgeHours: 4 }).why)], "the comment says it is stale, why, and that the branch is kept");
  assert.notEqual(world().pulls.get(9)?.closedAt ?? null, null, "and the pull request is closed");
});

test("checksGreen is NOT read from statusCheckRollup — that field unions superseded runs", () => {
  const now = new Date("2026-09-08T10:00:00Z");
  const behind = prForDecision({ number: 1, headRefName: "b", createdAt: "2026-09-08T00:00:00Z",
    isDraft: false, labels: [], mergeStateStatus: "BEHIND" }, now);
  assert.equal(behind.checksGreen, true);
  assert.equal(decideForPR(behind, { maxAgeHours: 4 }).action, "keep");
  const dirty = prForDecision({ number: 2, headRefName: "d", createdAt: "2026-09-08T00:00:00Z",
    isDraft: false, labels: [], mergeStateStatus: "DIRTY" }, now);
  assert.equal(dirty.checksGreen, false, "DIRTY is the PR's own problem; the train will not touch it");
});

test("THE FIXTURE: every decision, against recorded gh output committed beside this test", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  const now = new Date(fixture._now);
  const decisionOf = (pr: FixturePullRow) => [pr.number, decideForPR(prForDecision(pr, now), { maxAgeHours: 4 })] as const;
  const decided = new Map<number, ReturnType<typeof decideForPR>>(fixture.prs.map(decisionOf));

  assert.equal(decided.size, 8, "the fixture must carry all eight rows");

  assert.equal(decided.get(901)?.action, "keep", "3h59m is under the line");
  assert.equal(decided.get(902)?.action, "close", "4h01m is over it");
  assert.equal(decided.get(903)?.action, "keep", "a 30h draft was never offered for merge");
  assert.equal(decided.get(904)?.action, "keep", "a person labelled it `blocked`; a clock does not overrule that");
  assert.equal(decided.get(905)?.action, "keep", "green and behind is the train's, waiting its turn");
  assert.equal(decided.get(906)?.action, "close", "25h and DIRTY -- nothing is coming for it (#172's shape)");
  assert.equal(decided.get(486)?.action, "keep");
  assert.equal(decided.get(485)?.action, "keep");
});
test("the fixture says which rows are RECORDED and which are CONSTRUCTED", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  for (const pr of fixture.prs) assertRowIsClassified(pr);
  assert.ok(fixture.prs.some((pr: SourcedRow) => pr._source === "recorded"),
    "at least one row must be real recorded output, or this is a hand-written set wearing a fixture's name");
  assert.match(fixture._recordedAt, /^\d{4}-\d{2}-\d{2}T/, "a recording without a date cannot be aged");
});

function assertRowIsClassified(pr: ClassifiableRow): void {
  const source = String(pr._source ?? "");
  const isClassified = source === "recorded"
    || (source.startsWith("constructed") && source.length > "constructed — ".length + 10);
  assert.ok(isClassified,
    `PR ${pr.number}'s _source is ${JSON.stringify(source)} -- it must be exactly "recorded", or `
    + "\"constructed — <why this case is not in the live queue>\"");
}

const FIRST_PR = 9;
const SECOND_PR = 10;

/**
 * `main --close` over two stale PRs, with the one call named by `failAt` made to throw. A throw that escaped `main` would exit 1, the code for candidates, so the failure is caught and given its own exit code.
 * @param failAt the call that throws, named as in `armCloseWorld`, or null when none does
 */
function driveClose(failAt: string | null) {
  const calls = armCloseWorld(failAt);
  const errs: string[] = [];
  return { ...closeOnce(errs), calls, errs };
}

function closeOnce(errs: string[]): CloseAttempt {
  try {
    return { code: strandedMain(["--close"], { out: () => {}, err: (line: string) => { errs.push(line); } }), thrown: null };
  } catch (error) {
    return { code: undefined, thrown: error };
  }
}

/**
 * Arms the sweep over two stale pull requests and returns the list of calls it will be recorded in. The one call that throws is named `"<verb> <number>"` (`list`, `comment 9`, `close 10`), or none.
 * @param failAt the call that throws, named as above, or null when none does
 */
function armCloseWorld(failAt: string | null): string[] {
  resetHost();
  seedStale([FIRST_PR, SECOND_PR]);
  if (failAt === "list") world().failures.set("openPullsForSweep", new Error("Command failed: gh pr list"));
  const calls = ["list"];
  world().tail.pullwork.onWrite = (line) => {
    const call = line.replace("commentOnCheckoutPull #", "comment ").replace("closeCheckoutPull #", "close ");
    calls.push(call);
    if (call === failAt) throw new Error(`Command failed: gh pr ${call}`);
  };
  return calls;
}

test("#1480 ACCEPTANCE: a close that FAILS after its comment landed exits LANDED_THEN_FAILED, naming what closed and what is still open", () => {
  const driven = driveClose("close 10");
  assert.equal(driven.thrown, null, "the failure is caught, never left to Node's uncaught-throw exit");
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.ok(![EXIT.OK, EXIT.CANDIDATES, EXIT.CANNOT_ASK].includes(EXIT.LANDED_THEN_FAILED), "a code no other outcome uses");
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9", "comment 10", "close 10"]);
  assert.equal(driven.errs.length, 1, "one report");
  assert.match(driven.errs[0], /^LANDED, THEN FAILED: `gh pr close 10` failed/);
  assert.match(driven.errs[0], /Closed with a comment, branch kept: #9\./, "it names the PR that closed");
  assert.match(driven.errs[0], /#10 has its closure comment but is still OPEN\. Run only `gh pr close 10`/,
    "and the one command that finishes the job without a second comment");
  assert.match(driven.errs[0], /Command failed: gh pr close 10/, "with the failure's own message");
});

test("#1480: a COMMENT that fails after an earlier close exits LANDED_THEN_FAILED and says re-running --close is safe", () => {
  const driven = driveClose("comment 10");
  assert.equal(driven.thrown, null);
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9", "comment 10"], "no PR is closed without its comment");
  assert.match(driven.errs[0], /branch kept: #9\. Nothing was written to #10\. Re-running --close once the cause below is gone is safe/);
});

test("#1480: the FIRST close failing exits LANDED_THEN_FAILED too -- its comment had landed", () => {
  const driven = driveClose("close 9");
  assert.equal(driven.code, EXIT.LANDED_THEN_FAILED);
  assert.deepEqual(driven.calls, ["list", "comment 9", "close 9"]);
  assert.match(driven.errs[0], /branch kept: none\. #9 has its closure comment but is still OPEN/);
});

test("#1480 CONTROL: a failure before anything landed exits CANNOT_ASK; a --close where every call succeeds exits OK", () => {
  const list = driveClose("list");
  assert.equal(list.thrown, null);
  assert.equal(list.code, EXIT.CANNOT_ASK);
  assert.deepEqual(list.calls, ["list"], "no comment and no close after a failed listing");
  assert.match(list.errs[0], /^COULD NOT SWEEP: Command failed/);
  const first = driveClose("comment 9");
  assert.equal(first.code, EXIT.CANNOT_ASK);
  assert.deepEqual(first.calls, ["list", "comment 9"]);
  assert.match(first.errs[0], /^COULD NOT SWEEP: `gh pr comment 9` failed before any PR was commented on or closed -- nothing was changed/);
  const clean = driveClose(null);
  assert.equal(clean.thrown, null);
  assert.equal(clean.code, EXIT.OK);
  assert.deepEqual(clean.errs, []);
  assert.deepEqual(clean.calls, ["list", "comment 9", "close 9", "comment 10", "close 10"]);
});

test("#1480: the block above EXIT documents every exit code, each on its own line", () => {
  const block = readFileSync(SCRIPT, "utf8").split("export const EXIT", 1)[0].split("/**").at(-1) ?? "";
  for (const code of Object.values(EXIT)) {
    assert.match(block, new RegExp(String.raw`^ \*\s+${code}\s+\S`, "m"), `exit ${code} has its own line in the block`);
  }
});
