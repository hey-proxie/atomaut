// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
/**
 * `ready-label-audit` prints `missingStatusRefusal`'s sentence verbatim, so the fixtures drive it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyAbsentReadyRows, missingStatusRefusal, readyRowsMissingStatus } from "../../board/board-snapshot.ts";

test("readyRowsMissingStatus: a ready row with a Status is reported under NEITHER cause", () => {
  const items = [{ itemId: "PVTI_1", number: 725, title: "row", status: "Ready", state: "OPEN" }];
  assert.deepEqual(readyRowsMissingStatus(items, [725]), { absentFromItems: [], boardedWithoutStatus: [] });
});

test("readyRowsMissingStatus: a ready row present but with a null Status is `boardedWithoutStatus` -- "
  + "the exact shape a narrowed fieldValues read produces, and the ONLY shape #747 describes", () => {
  const items = [{ itemId: "PVTI_1", number: 725, title: "row", status: null, state: "OPEN" }];
  assert.deepEqual(readyRowsMissingStatus(items, [725]), { absentFromItems: [], boardedWithoutStatus: [725] });
});

test("readyRowsMissingStatus: a ready row absent from the snapshot entirely is `absentFromItems`, NOT "
  + "`boardedWithoutStatus` -- it is not evidence about fieldValues at all", () => {
  assert.deepEqual(readyRowsMissingStatus([], [725]), { absentFromItems: [725], boardedWithoutStatus: [] });
});

test("readyRowsMissingStatus: draft items (number null) never match a ready issue number and are "
  + "ignored rather than crashing the lookup", () => {
  const items = [{ itemId: "PVTI_draft", number: null, title: null, status: null, state: null }];
  assert.deepEqual(readyRowsMissingStatus(items, [725]), { absentFromItems: [725], boardedWithoutStatus: [] });
});

test("readyRowsMissingStatus: an empty ready population always passes -- nothing to check", () => {
  assert.deepEqual(readyRowsMissingStatus([{ itemId: "x", number: 1, title: "t", status: null, state: "OPEN" }], []),
    { absentFromItems: [], boardedWithoutStatus: [] });
});

test("readyRowsMissingStatus: both causes at once come back separated, not merged into one list", () => {
  const items = [{ itemId: "PVTI_1", number: 717, title: "boarded", status: null, state: "OPEN" }];
  assert.deepEqual(readyRowsMissingStatus(items, [717, 725]),
    { absentFromItems: [725], boardedWithoutStatus: [717] });
});

const NO_REQUEST = () => { throw new Error("the discriminating read must not be made"); };

const REFUSED_READ = () => { throw new Error("FORBIDDEN: Resource not accessible by personal access token"); };
const ECHO_REQUEST = (commandArguments: string[]) => JSON.stringify(commandArguments);

test("#2157: classifyAbsentReadyRows makes NO request for an empty absent list -- the positive control "
  + "for the two emptiness assertions below is every other case in this group", () => {
  assert.deepEqual(classifyAbsentReadyRows([], { request: NO_REQUEST, readTouched: NO_REQUEST }),
    { offBoard: [], boardedButNotEnumerated: [], undecided: [], undecidedReason: null });
});

test("#2157: a row GitHub reports no Project item for is `offBoard` -- the board is wrong", () => {
  assert.deepEqual(classifyAbsentReadyRows([2093], { request: NO_REQUEST, readTouched: touchedOnBoard([]) }),
    { offBoard: [2093], boardedButNotEnumerated: [], undecided: [], undecidedReason: null });
});

test("#2157: a row GitHub DOES report an item for is `boardedButNotEnumerated` -- this read is short", () => {
  assert.deepEqual(classifyAbsentReadyRows([2093], { request: NO_REQUEST, readTouched: touchedOnBoard([2093]) }),
    { offBoard: [], boardedButNotEnumerated: [2093], undecided: [], undecidedReason: null });
});

test("#2157: both at once are split, in the order they were asked about -- the live hour had one of each", () => {
  assert.deepEqual(
    classifyAbsentReadyRows([2093, 2155], { request: NO_REQUEST, readTouched: touchedOnBoard([2155]) }),
    { offBoard: [2093], boardedButNotEnumerated: [2155], undecided: [], undecidedReason: null });
});

test("#2157: a refused per-issue read makes every absent row `undecided`, carrying the read's own "
  + "refusal -- never silently one arm, and never a pass", () => {
  assert.deepEqual(classifyAbsentReadyRows([2093, 2155], { request: NO_REQUEST, readTouched: REFUSED_READ }), {
    offBoard: [], boardedButNotEnumerated: [], undecided: [2093, 2155],
    undecidedReason: "FORBIDDEN: Resource not accessible by personal access token",
  });
});

test("#2157: classifyAbsentReadyRows hands its `request` to the read rather than building its own", () => {
  let seen: unknown = null;
  classifyAbsentReadyRows([2093], { request: ECHO_REQUEST, readTouched: (ns, dependencies) => { seen = dependencies.request; return touchedOnBoard([])(ns); } });
  assert.equal(seen, ECHO_REQUEST);
});

test("#2157: missingStatusRefusal is null when every ready row is accounted for -- and NOTHING ELSE in "
  + "this group returns null, which is what makes that assertion mean something", () => {
  assert.equal(missingStatusRefusal({
    offBoard: [], boardedButNotEnumerated: [], boardedWithoutStatus: [], undecided: [], undecidedReason: null,
  }), null);
});

test("#2157: missingStatusRefusal counts every cause in its total and names each cause it found, and "
  + "only those", () => {
  const refusal = missingStatusRefusal({
    offBoard: [2093, 2092], boardedButNotEnumerated: [2155], boardedWithoutStatus: [725],
    undecided: [], undecidedReason: null,
  });
  assert.match(String(refusal), /4 open ready row\(s\) are not accounted for/);
  assert.match(String(refusal), /OFF THE BOARD -- THE BOARD IS WRONG, NOT THIS READ: #2093, #2092/);
  assert.match(String(refusal), /NOT YET IN THIS QUERY'S PAGES -- THE READ IS SHORT: #2155/);
  assert.match(String(refusal), /IN THIS READ WITH NO STATUS -- THE READ IS SHORT: #725/);
  assert.doesNotMatch(String(refusal), /CANNOT TELL/);
});

test("#2157: the OFF THE BOARD arm alone never prints either short-read sentence -- the defect was one "
  + "sentence printed over three populations, so each line must be absent when its cause is", () => {
  const refusal = String(missingStatusRefusal({
    offBoard: [2093], boardedButNotEnumerated: [], boardedWithoutStatus: [], undecided: [], undecidedReason: null,
  }));
  assert.match(refusal, /1 open ready row\(s\) are not accounted for/);
  assert.doesNotMatch(refusal, /THE READ IS SHORT/);
  assert.doesNotMatch(refusal, /fieldValues has no totalCount/);
  assert.doesNotMatch(refusal, /CANNOT TELL/);
});

test("#2157: the #747 arm alone still cites #747 and still refuses -- this row separates the causes, it "
  + "does not relax the floor", () => {
  const refusal = String(missingStatusRefusal({
    offBoard: [], boardedButNotEnumerated: [], boardedWithoutStatus: [725], undecided: [], undecidedReason: null,
  }));
  assert.match(refusal, /refusing to report it as complete/);
  assert.match(refusal, /#747: fieldValues has no totalCount to check itself/);
  assert.doesNotMatch(refusal, /OFF THE BOARD/);
});

test("#2157: the CANNOT TELL arm carries the refusal that caused it, so a reader can act on the reason "
  + "rather than on the fact that something went wrong", () => {
  const refusal = String(missingStatusRefusal({
    offBoard: [], boardedButNotEnumerated: [], boardedWithoutStatus: [], undecided: [2093],
    undecidedReason: "FORBIDDEN: Resource not accessible by personal access token",
  }));
  assert.match(refusal, /CANNOT TELL off-board from short-read: #2093/);
  assert.match(refusal, /FORBIDDEN: Resource not accessible by personal access token/);
});

/**
 * A `readTouched` that answers the per-issue read from a list of issue numbers GitHub reports as items on this Project.
 * @param onBoard the issue numbers that are items on the Project
 */
function touchedOnBoard(onBoard: number[]) {
  return (issueNumbers: number[]) => ({
    items: issueNumbers.filter((n) => onBoard.includes(n)).map((n) => ({
      itemId: `PVTI_touched_${n}`, number: n, title: `row ${n}`, status: "Ready", state: "OPEN",
    })),
    notOnBoard: issueNumbers.filter((n) => !onBoard.includes(n)),
  });
}

test("readyRowsMissingStatus: excludeIssueNumber removes exactly that row from the report, even though "
  + "it is genuinely ready with no Status -- the #891 self-trip shape", () => {
  assert.deepEqual(readyRowsMissingStatus([], [891], 891), { absentFromItems: [], boardedWithoutStatus: [] });
});

test("readyRowsMissingStatus: excludeIssueNumber does not blind the floor to a DIFFERENT ready row "
  + "missing its Status -- only the named row is exempt", () => {
  const items = [{ itemId: "PVTI_1", number: 717, title: "unrelated", status: null, state: "OPEN" }];
  assert.deepEqual(readyRowsMissingStatus(items, [717, 891], 891),
    { absentFromItems: [], boardedWithoutStatus: [717] });
});

test("readyRowsMissingStatus: excludeIssueNumber defaults to null, excluding nothing -- every existing "
  + "caller (a plain snapshot, an audit) sees every row honestly", () => {
  assert.deepEqual(readyRowsMissingStatus([], [725]), { absentFromItems: [725], boardedWithoutStatus: [] });
});
