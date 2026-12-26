// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for row-file's filing through the fake code host: the gh calls it makes, the board and label steps, and the refusals that stop a filing.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { testEach } from "../../lib/test-each.ts";
import { appendFiledBy } from "../../row-file/issue-body-and-region-checks.ts";
import { createIssue } from "../../row-file/roadmap-and-milestone-checks.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { CliFailure } from "./filing.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { CLI, CLI_ENV, COMPLETE_BODY, DOCS_LANE, FILED_URL, PIPELINE_LANE, RELEASE, SKIP_NO_PACKAGES, afterRun, capturingWrites, filed, filingReportingStderr, happyDependencies } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


test("ACCEPTANCE: a complete body with --session= files -- spawnGh receives the body WITH Filed-by "
  + "appended and --session stripped, but NO --label at all: the board label is added later, never at "
  + "creation time (see #844's own header for why)", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  let called: string[] | null = null;
  const code = createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog"),
    spawnGh: (a) => { called = a; return FILED_URL; },
  });
  assert.equal(code, 0);
  assert.deepEqual(called, ["--title", "a real row", ...RELEASE, "--body",
    appendFiledBy(COMPLETE_BODY, "worker-contracts")]);
});

test("#844 ACCEPTANCE, MUTATION TARGET: the board label is added via a SEPARATE gh issue edit call, "
  + "AFTER the Status move succeeds, never before -- the exact ordering #867's own live dogfooding run "
  + "proved necessary: a `ready` label present before the item has a Status makes the row itself the "
  + "shape #747's board-safety floor refuses, on its own snapshot, every time", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE, "--ready"];
  const dependencies = happyDependencies("worker-contracts", "ready");
  const order = filed.current.log.order;
  const code = createIssue(argv, {
    ...dependencies,
    moveStatus: (n: number, s: string) => { order.push(`status:${s}`); return { moved: true as const }; },
  });
  assert.equal(code, 0);
  assert.deepEqual(order, ["board", "status:Ready", "label:ready"],
    `board, then Status, then the label -- got: ${JSON.stringify(order)}`);
});

test("ACCEPTANCE: the issue is added to Project 2 and its Status is moved to match the label, both "
  + "AFTER a successful gh issue create", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const moveCalls: [number, string][] = [];
  const code = createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog"),
    moveStatus: (n: number, s: string) => { moveCalls.push([n, s]); return { moved: true }; },
  });
  assert.equal(code, 0);
  assert.deepEqual(filed.current.log.itemAdds, [{ owner: "a11ign", number: 1, url: FILED_URL }], "added once, to Project 1 of the tracker's owner, by the issue's own URL");
  assert.deepEqual(moveCalls, [[900, "Backlog"]]);
});

test("ACCEPTANCE, MUTATION TARGET: the issue number and https URL are read back and printed only after "
  + "every check confirms -- prints exactly the issue's own URL", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const { result: code, text: printed } = capturingWrites("stdout", () => createIssue(argv, happyDependencies("worker-contracts", "backlog")));
  assert.equal(code, 0);
  assert.equal(printed, `${FILED_URL}\n`);
});

test("#883 ACCEPTANCE: a MULTI-LANE Region derives and applies BOTH lane labels through the whole "
  + "createIssue flow -- ensureLabels is asked to create both, and both are added in the same edit call "
  + "as the board label", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const wideLane = { ...PIPELINE_LANE, lane: "wide", owner: "worker-a", paths: ["packages/lab/"] };
  const narrowLane = { ...DOCS_LANE, lane: "narrow", owner: "worker-b", paths: ["packages/lab/src/packaging/"] };
  const ensured: string[][] = [];
  const code = createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog", {
      fetchLabels: () => ({ number: 900, title: "a real row",
        labels: ["backlog", "lane:worker-a", "lane:worker-b"] }),
      loadLanesConfig: () => ({ lanes: [wideLane, narrowLane] }),
    }),
    ensureLabels: (labels: string[]) => { ensured.push(labels); },
  });
  assert.equal(code, 0);
  assert.deepEqual(ensured[0]?.toSorted(compareCodeUnits), ["backlog", "lane:worker-a", "lane:worker-b"].toSorted(compareCodeUnits));
  const [edit] = filed.current.log.edits;
  assert.ok(edit, "expected an edit of the row's labels");
  assert.deepEqual(filed.current.log.edits.length, 1, "in the SAME edit as the board label");
  assert.ok(edit.includes("lane:worker-a") && edit.includes("lane:worker-b"), `expected both lane labels in the edit; got: ${JSON.stringify(edit)}`);
});

test("#883 ACCEPTANCE, MUTATION TARGET: an unreadable/malformed docs/lane-ownership.json refuses BEFORE "
  + "gh issue create runs -- CANNOT_ASK, never \"nothing has a lane\"", () => {
  const argv = ["--title", "x", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  let isCalled = false;
  const code = createIssue(argv, {
    spawnGh: () => { isCalled = true; return FILED_URL; },
    run: () => { throw new Error("gh exited 4: not logged in"); },
    loadLanesConfig: () => null,
  });
  assert.equal(code, 1);
  assert.equal(isCalled, false, "nothing must be filed when the lane cannot be derived");
});

test("ACCEPTANCE: no --session= at all refuses -- spawnGh is NEVER called, even with a complete body", () => {
  const argv = ["--title", "a real row", "--body", COMPLETE_BODY];
  let isCalled = false;
  const code = createIssue(argv, { spawnGh: () => { isCalled = true; return FILED_URL; } });
  assert.equal(code, 1);
  assert.equal(isCalled, false);
});

test("ACCEPTANCE: an incomplete body still refuses even with --session= present -- spawnGh is NEVER called", () => {
  const argv = ["--title", "a real row", "--body", "no sections at all", "--session=worker-contracts", ...RELEASE];
  let isCalled = false;
  const code = createIssue(argv, { spawnGh: () => { isCalled = true; return FILED_URL; } });
  assert.equal(code, 1);
  assert.equal(isCalled, false, "gh issue create must never run when the body is incomplete");
});

test("a gh failure (non-zero exit) is surfaced as this tool's own exit code, not swallowed as success", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "x", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const code = createIssue(argv, {
    spawnGh: () => { throw Object.assign(new Error("gh failed"), { status: 7 }); },
    run: afterRun(""),
  });
  assert.equal(code, 7);
});

test("#844 ACCEPTANCE: gh issue create succeeding but printing something that is not a real issue URL "
  + "is refused distinctly -- filed, but unboardable and unverifiable", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "x", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const code = createIssue(argv, { spawnGh: () => "not a url at all", run: afterRun("") });
  assert.equal(code, 2);
});

test("#844 ACCEPTANCE: a failure adding the issue to Project 2 is refused distinctly (exit 2), naming "
  + "the issue number and the hand-recovery command -- it is NOT reported as a plain success", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, stderr } = filingReportingStderr({}, { operation: "addRowToProject", message: "gh: could not add item" });
  assert.equal(code, 2);
  assert.match(stderr, /FILED as #900/);
  assert.match(stderr, /could NOT add it to Project/);
  assert.match(stderr, /gh project item-add 1 --owner a11ign --url/);
});

test("#844 ACCEPTANCE, MUTATION TARGET: a Status move that does not succeed is refused distinctly "
  + "(exit 2), never reported as filed cleanly", { skip: SKIP_NO_PACKAGES }, () => {
  const argv = ["--title", "x", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const code = createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog"),
    moveStatus: () => ({ moved: false, reason: "gh: rate limited", notOnBoard: false }),
  });
  assert.equal(code, 2);
});

test("#844 ACCEPTANCE: a label-add failure AFTER a successful Status move is refused distinctly (exit "
  + "2), naming the issue number and the Status already set, never reported as filed cleanly", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, stderr } = filingReportingStderr({}, { operation: "addLabelsToRowIn", message: "gh: label add failed" });
  assert.equal(code, 2);
  for (const said of [/FILED as #900, boarded with Status "Backlog"/, /`backlog`\/`lane:any` could not be added/]) assert.match(stderr, said);
});

test("#844 ACCEPTANCE, MUTATION TARGET: everything succeeds but the READ-BACK disagrees (e.g. the label "
  + "did not actually stick) -- refused distinctly (exit 2), naming what is missing, never reported as "
  + "filed cleanly on the strength of the write calls alone", { skip: SKIP_NO_PACKAGES }, () => {
  const { code, stderr } = filingReportingStderr({ fetchLabels: () => ({ number: 900, title: "x", labels: [] }) });
  assert.equal(code, 2);
  assert.match(stderr, /FILED as #900/);
  assert.match(stderr, /the `backlog` label/);
});

testEach("REAL CLI: an unrecognised flag is refused by name, before gh ever runs", [
  {
    name: "an unrecognised flag is refused by name, before gh ever runs",
    args: [CLI, "--title", "x", "--body", "y", "--session=worker-contracts", ...RELEASE, "--bogus-flag"],
    status: 2,
    statusMessage: "expected exit 2 from refuseUnknownFlags, got: ",
    says: [/--bogus-flag/],
    notSays: [],
  },
  {
    name: "--session= itself is a KNOWN flag to the guard, never refused as unrecognised",
    args: [CLI, "--title", "x", "--body", "no sections", "--session=worker-contracts", ...RELEASE],
    status: 1,
    statusMessage: "expected the section-check refusal, got: ",
    says: [],
    notSays: [/unknown flag/i],
  },
], (scenario) => {
  assert.throws(
    () => execFileSync("node", scenario.args, { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, scenario.status, `${scenario.statusMessage}${failure.stderr}`);
      for (const re of scenario.says) assert.match(failure.stderr ?? "", re);
      for (const re of scenario.notSays) assert.doesNotMatch(failure.stderr ?? "", re);
      return true;
    },
  );
});

test("REAL CLI: a genuinely known gh flag (e.g. -l/--label) is NOT refused by the flag guard -- it is "
  + "refused by the SECTION check instead, proving the guard did not swallow it as unknown", () => {
  assert.throws(
    () => execFileSync("node",
      [CLI, "--title", "x", "--body", "no sections", "--session=worker-contracts", ...RELEASE, "-l", "backlog"],
      { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, 1, `expected the section-check refusal (exit 1), got: ${failure.stderr}`);
      assert.match(failure.stderr ?? "", /missing/);
      assert.doesNotMatch(failure.stderr ?? "", /unknown flag/i);
      return true;
    },
  );
});

test("REAL CLI: no --session= at all refuses with its own message, distinct from the section refusal", () => {
  assert.throws(
    () => execFileSync("node", [CLI, "--title", "x", "--body", COMPLETE_BODY], { encoding: "utf8", env: CLI_ENV }),
    (error: unknown) => {
      const failure = error as CliFailure;
      assert.equal(failure.status, 1);
      assert.match(failure.stderr ?? "", /--session=<name> is required/);
      return true;
    },
  );
});
