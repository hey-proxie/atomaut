// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for the lane labels a filing applies, and the board and label spellings it takes from the arguments.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { appendFiledBy } from "../../row-file/issue-body-and-region-checks.ts";
import { createIssue } from "../../row-file/roadmap-and-milestone-checks.ts";
import { labelRefusal, labelValuesFromArgv, withoutLabels } from "../../row-file/title-kind-and-label-refusals.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { DerivedFiling } from "./lanes.types.ts";
import { COMPLETE_BODY, FILED_URL, FILER, READ_BACK_OUT_OF_RELEASE, RELEASE, SKIP_NO_PACKAGES, capturingWrites, fileWatching, filed, happyDependencies, lanesIn } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


/**
 * Asserts that a filing with the typed lane `spelling` refuses before `gh` runs, and names both lanes.
 * @param spelling the arguments that type the lane
 */
function assertLaneSpellingRefused(spelling: string[]): void {
  const { code, created, said } = fileWatching([...FILER, ...spelling]);
  assert.equal(code, 1, `${spelling.join(" ")} must refuse`);
  assert.equal(created, null, "refused BEFORE `gh issue create`, so nothing is left for the board to trip over");
  assert.match(said, /lane:orchestrator/i, "the lane the filer typed is named, in the filer's own spelling");
  assert.match(said, /\(lane:any\)/, "and the lane the Region derives");
}

test("#1322 ACCEPTANCE (case 1): an explicit lane that DIFFERS from the derived one refuses before filing, naming both", { skip: SKIP_NO_PACKAGES }, () => {
  for (const spelling of [["--label=lane:orchestrator"], ["--label", "lane:orchestrator"], ["-l", "lane:orchestrator"],
    ["--label", "out-of-release,lane:orchestrator"], ["--label=Lane:Orchestrator"]]) {
    assertLaneSpellingRefused(spelling);
  }
});

test("#1322 CONTROL (case 1): an explicit lane EQUAL to the derived one files, with exactly one lane label", { skip: SKIP_NO_PACKAGES }, () => {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- created is null when no filing ran, and a destructuring default only covers undefined
  const { code, created, added } = fileWatching([...FILER, "--label=lane:any"],
    { fetchLabels: () => ({ number: 900, title: "a real row", labels: ["backlog", "lane:any"] }) });
  assert.equal(code, 0);
  assert.deepEqual(lanesIn([...(created ?? []), ...added]), ["lane:any"],
    "one lane, the derived one -- a typed copy that agrees neither adds a second nor goes missing");
  const shouted = fileWatching([...FILER, "--label=LANE:ANY"],
    { fetchLabels: () => ({ number: 900, title: "a real row", labels: ["backlog", "lane:any"] }) });
  assert.equal(shouted.code, 0, "a case variant of the derived lane is not a contradiction");
  assert.deepEqual(labelValuesFromArgv(shouted.created ?? []), [], "and it does not reach gh issue create beside the derived one");
});

/**
 * Asserts that a filing typing the ready `spelling` files as `--ready`: Ready on the board, `ready` and never `backlog`.
 * @param spelling the arguments that type the ready label
 */
function assertReadySpellingBoardsReady(spelling: string[]): void {
  // eslint-disable-next-line unicorn/prefer-default-parameters -- created is null when no filing ran, and a destructuring default only covers undefined
  const { code, created, added, moved } = fileWatching([...FILER, ...spelling], {
    fetchBoardStatus: () => "Ready",
    fetchLabels: () => ({ number: 900, title: "a real row", labels: ["ready", "lane:any"] }),
  });
  assert.equal(code, 0, `${spelling.join(" ")} files`);
  assert.deepEqual(moved, ["Ready"], "treated as --ready: the Status is Ready");
  assert.ok(added.includes("ready") && !added.includes("backlog"), `ready, never backlog too -- added ${JSON.stringify(added)}`);
  assert.ok(labelValuesFromArgv(created ?? []).every((label) => label.toLowerCase() !== "ready"),
    "and `ready` does not reach `gh issue create`: a ready label before the Status is #867's own refusal");
}

test("#1322 ACCEPTANCE (case 2): `--label=ready` boards Ready and is never `backlog` too", { skip: SKIP_NO_PACKAGES }, () => {
  for (const spelling of [["--label=ready"], ["--label", "ready"], ["-l", "ready,lane:any"], ["--label=Ready"]]) {
    assertReadySpellingBoardsReady(spelling);
  }
});

test("#1322 CONTROL (case 2): no board flag at all still files `backlog`", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, added, moved } = fileWatching(FILER);
  assert.equal(code, 0);
  assert.deepEqual(moved, ["Backlog"]);
  assert.ok(added.includes("backlog") && !added.includes("ready"));
});

/**
 * Asserts that a filing typing both board labels refuses before `gh` runs.
 * @param both the arguments that type both labels
 */
function assertBothBoardLabelsRefused(both: string[]): void {
  const { code, created, said } = fileWatching([...FILER, ...both]);
  assert.equal(code, 1, `${both.join(" ")} must refuse`);
  assert.equal(created, null);
  assert.match(said, /both `ready` and `backlog`/);
}

test("#1322: `ready` and `backlog` together refuse, in any mix of --ready and --label", { skip: SKIP_NO_PACKAGES }, () => {
  for (const both of [["--ready", "--label", "backlog"], ["--label=ready,backlog"], ["-l", "backlog", "--label=ready"],
    ["--ready", "--label=Backlog"]]) {
    assertBothBoardLabelsRefused(both);
  }
});

test("#1322: the board and lane labels never reach `gh issue create`; every other label does, in its own spelling", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, created } = fileWatching([...FILER, "-l", "out-of-release", "--label=backlog,lane:any,docs"],
    READ_BACK_OUT_OF_RELEASE);
  assert.equal(code, 0);
  assert.deepEqual(labelValuesFromArgv(created ?? []), ["out-of-release", "docs"]);
  const at = (created ?? []).indexOf("out-of-release");
  assert.equal((created ?? [])[at - 1], "-l", "an occurrence nothing was dropped from keeps its original spelling");
});

test("#1322: labelValuesFromArgv reads every spelling gh takes; withoutLabels drops an emptied occurrence whole", () => {
  assert.deepEqual(labelValuesFromArgv(["--label", "a,b", "--label=c", "-l", "d", "-l=e", "--title", "-l"]),
    ["a", "b", "c", "d", "e"], "a trailing flag with no value is not a label");
  assert.deepEqual(withoutLabels(["--title", "x", "--label", "ready", "-l=lane:any,keep"], ["ready", "lane:any"]),
    ["--title", "x", "--label", "keep"]);
  assert.equal(labelRefusal(["--label", "lane:pm"], ["lane:pm", "lane:dispatcher"]), null,
    "a typed lane that is one of several derived lanes is not a contradiction");
});

/** What each Region x Acceptance cell must derive, written out by hand so the test is not the code it checks. */
const LANE_CELLS = [
  { region: "no lane", acceptance: "npx tsx --test x", lanes: { lanes: [] }, derived: ["lane:any"] },
  { region: "an owned lane", acceptance: "npx tsx --test x",
    lanes: { lanes: [{ owner: "ceo", paths: ["packages/lab/src/packaging/foo.ts"] }] }, derived: ["lane:ceo"] },
  { region: "no lane", acceptance: "npm run lab:status", lanes: { lanes: [] }, derived: ["lane:orchestrator"] },
  { region: "an owned lane", acceptance: "npm run lab:status",
    lanes: { lanes: [{ owner: "ceo", paths: ["packages/lab/src/packaging/foo.ts"] }] },
    derived: ["lane:ceo", "lane:orchestrator"] },
];

const TYPED_LANES = [[], ["--label=lane:any"], ["--label=lane:orchestrator"], ["--label=lane:ceo"],
  ["--label=lane:any,lane:orchestrator"]];

/**
 * Checks one typed filing of `cell`: a typed lane the Region derives files with the derived set, and any other refuses.
 * @param cell the Region and Acceptance the filing is made with
 * @param typed the lane labels typed on the command line
 * @returns whether the filing files
 */
function assertOneLaneFiling(cell: (typeof LANE_CELLS)[number], typed: string[]): boolean {
  const said = `${cell.region} + ${cell.acceptance} + typed [${typed.join(" ")}]`;
  const { code, applied } = lanesAppliedBy(cell, typed);
  const files = labelValuesFromArgv(typed).every((lane) => cell.derived.includes(lane));
  if (files) {
    assertDerivedFiling({ said, code, applied, derived: cell.derived });
  } else {
    assert.equal(code, 1, `${said}: a typed lane the Region and Acceptance do not derive refuses`);
    assert.deepEqual(applied, [], `${said}: and nothing reaches gh`);
  }
  assert.equal(applied.includes("lane:any") && applied.length > 1, false, `${said}: an answer beside its negation`);
  return files;
}

/** One filing of `cell`'s body with `typed` appended: the exit code, and the lanes that reached `gh`. */
function lanesAppliedBy(cell: (typeof LANE_CELLS)[number], typed: string[]) {
  const body = COMPLETE_BODY.replace("npx tsx --test x", () => cell.acceptance);
  assert.equal(body.includes(cell.acceptance), true, "the Acceptance replacement landed");
  const argv = ["--title", "a real row", "--body", body, "--session=worker-contracts", ...RELEASE, ...typed];
  let created: string[] = [];
  const { result: code } = capturingWrites("stderr", () => createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog", {
      loadLanesConfig: () => cell.lanes,
      fetchLabels: () => ({ number: 900, title: "a real row", labels: ["backlog", ...cell.derived] }),
      readBackBody: appendFiledBy(body, "worker-contracts"),
    }),
    spawnGh: (a: string[]) => { created = a; return FILED_URL; },
  }));
  return { code, applied: lanesIn([...labelValuesFromArgv(created), ...filed.current.log.edits.flat()]).toSorted(compareCodeUnits) };
}

/**
 * Asserts that a filing whose typed lanes are all derived files, and applies exactly the derived set, once each.
 * @param filing the filing's outcome
 * @param filing.said the case, named in the messages
 * @param filing.code the filing's exit code
 * @param filing.applied the lanes that reached gh
 * @param filing.derived the lanes the Region and Acceptance derive
 */
function assertDerivedFiling(filing: DerivedFiling): void {
  assert.equal(filing.code, 0, `${filing.said} files`);
  assert.deepEqual(filing.applied, filing.derived, `${filing.said}: the derived set, once each`);
}

test("#2147: the lanes a filing applies are the derived set exactly, and never `lane:any` beside an owned lane", { skip: SKIP_NO_PACKAGES }, () => {
  const filings = LANE_CELLS.flatMap((cell) => TYPED_LANES.map((typed) => assertOneLaneFiling(cell, typed)));
  const filed = filings.filter(Boolean).length;
  assert.equal(filed, 4 + 1 + 2 + 2,
    "positive control: the untyped filing of each of 4 cells, plus a typed lane wherever it IS derived "
    + "(`lane:any` in 1 cell, `lane:orchestrator` in 2, `lane:ceo` in 2), still files");
});
