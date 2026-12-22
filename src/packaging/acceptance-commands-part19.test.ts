/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 19) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  unmetCommandClosureRequirements, testFilesAmong, mutationRecordReport,
  changedFilesOfThisPullRequest,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import { unmetCommandRequirements } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { withGitSandbox } from "../lib/git-sandbox.ts";

import {
  CORPUS_FILE, FIXTURE_PROJECT, LAUNCH_DIRECTORY, NO_CAPABILITIES, REAL_FILE, RSTEST,
  fixtureProjectFiles, trackInGit, writeProject, writeSyntheticMixedModule,
} from "./acceptance-commands.test.support-1.ts";
import {
  NAMING_SPELLINGS, SOURCE_DIFF, TEST_DIFF, mergedPullRequest,
} from "./acceptance-commands.test.support-2.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2221 THE SAME FILE, THE SAME COMMAND, once the job HAS the capability: nothing unmet -- the refusal "
  + "tracked the capability, not the spelling", () => {
  const withCorpus = { ...NO_CAPABILITIES, corpus: true };
  for (const [spelling, command] of Object.entries(NAMING_SPELLINGS)) {
    assert.deepEqual(unmetCommandClosureRequirements(command(CORPUS_FILE), withCorpus), [], spelling);
  }
});

test("#2221: `--config <file>` names a file that exists and is no test -- it is NOT read as one", () => {
  // A file-shaped argument that is not a test file must not be walked: charging a command for its
  // runner's own configuration would refuse every named row.
  assert.deepEqual(unmetCommandClosureRequirements(`${RSTEST} --include ${REAL_FILE}`, NO_CAPABILITIES), []);
  assert.deepEqual(unmetCommandRequirements(`${RSTEST} --include ${REAL_FILE}`, NO_CAPABILITIES), []);
});

test("#2221: a NAMED command reports EVERY file it names; the suite short-circuits on the first -- exactly "
  + "the split the comment in the loop states", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const needy = ["a.test.mjs", "b.test.mjs"].map((name) => {
      const entry = join(dir, name);
      writeFileSync(entry, "import { safeRender } from \"./mixed-module.mjs\";\nsafeRender(1);\n");
      return entry;
    });
    const unmet = unmetCommandClosureRequirements(`npx rstest run --include ${needy.join(" ")}`,
      NO_CAPABILITIES);
    assert.deepEqual(unmet.map((u) => u.message.split(" ")[0]), ["a.test.mjs", "b.test.mjs"]);
    assert.equal(unmetCommandClosureRequirements("npm test", NO_CAPABILITIES).length, 1,
      "the whole-suite command still reports ONE refusal");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2221: a `// no-token:` declaration STILL suppresses it for a named file, and the same file with no "
  + "declaration is refused -- #827's mechanism is the author's answer and this row does not touch it", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const body = "import { safeRender } from \"./mixed-module.mjs\";\nsafeRender(1);\n";
    const undeclared = join(dir, "undeclared.test.mjs");
    const declared = join(dir, "declared.test.mjs");
    writeFileSync(undeclared, body);
    writeFileSync(declared, `// no-token: checkRelease\n${body}`);
    const command = (file: string) => `npx rstest run --include ${file}`;
    assert.deepEqual(
      unmetCommandClosureRequirements(command(undeclared), NO_CAPABILITIES).map((u) => u.requirement),
      ["token"], "the undeclared file needs a token and says so");
    assert.deepEqual(unmetCommandClosureRequirements(command(declared), NO_CAPABILITIES), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2221: a header-declared `// requires:` is charged for a named rstest file too", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    const file = join(dir, "needs-history.test.mjs");
    writeFileSync(file, "// requires: history\nexport {};\n");
    assert.deepEqual(unmetCommandRequirements(`npx rstest run --include ${file}`, NO_CAPABILITIES),
      [{ requirement: "history", files: [file] }]);
    assert.deepEqual(
      unmetCommandRequirements(`npx rstest run --include ${file}`, { ...NO_CAPABILITIES, history: true }), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2221: a command that names no test file is still never inspected, and one that names a file which "
  + "does not exist is skipped rather than throwing -- `testFileArgumentsResolve` owns that question", () => {
  assert.deepEqual(unmetCommandClosureRequirements("npm run lint", NO_CAPABILITIES), []);
  const elsewhere = CORPUS_FILE.replace("/src/", "/src/training/");
  assert.equal(existsSync(elsewhere), false, "the control's path must not exist, or it proves nothing");
  assert.deepEqual(unmetCommandClosureRequirements(`npx rstest run --include ${elsewhere}`, NO_CAPABILITIES), [],
    "a path that does not exist reads 0 for a reason that is NOT the hole -- the row's own first probe");
});

test("#2305: testFilesAmong finds every test-file shape this repo writes, and no source file", () => {
  assert.deepEqual(testFilesAmong(TEST_DIFF.files), ["packages/lab/src/packaging/x.test.ts"],
    "the positive control: the population the rest of this block relies on is not empty");
  const shapes = ["a/b.test.mjs", "packages/scorer/tests/test_vague_link_context.py", "a/b_test.py", "a/b.test.js"];
  assert.deepEqual(testFilesAmong(shapes), shapes);
  assert.deepEqual(testFilesAmong(["a/test-support/helper.ts", "a/contest.ts", "a/latest.mjs"]), []);
});

test("a11ign/a11ign#3282: a diff with a test and an empty `Mutation:` is MISSING, PRINTED, and does NOT fail", () => {
  for (const body of ["Closes #1\n\nMutation:\n\n## What changes", "Closes #1", "Mutation: none",
    "Mutation: <!-- what you broke -->"]) {
    const report = mutationRecordReport({ body, diff: TEST_DIFF });
    assert.equal(report.ok, true, `${JSON.stringify(body)} is paperwork, and paperwork no longer fails a pull request`);
    assert.match(report.line, /^MUTATION: MISSING \(printed, not failing\)/);
    assert.match(report.line, /x\.test\.ts/, "still names the test file that owes the record");
  }
});

test("a11ign/a11ign#3282: the other direction -- a DUPLICATE `Mutation:` header still FAILS, because that is a malformed body", () => {
  const report = mutationRecordReport({ body: "Mutation: npm run mutate\n\nMutation: none -- twice", diff: TEST_DIFF });
  assert.equal(report.ok, false);
  assert.match(report.line, /^MUTATION: DUPLICATE/);
});

test("#2305: a record, or `Mutation: none -- <reason>`, passes; a `none` with no reason is MISSING (printed)", () => {
  const record = mutationRecordReport({ body: "Mutation: npm run mutate -- --file x.mjs", diff: TEST_DIFF });
  assert.equal(record.ok, true);
  assert.match(record.line, /^MUTATION: RECORDED/);
  const prose = mutationRecordReport({ body: "Mutation:\nDeleted the guard; the test went red.", diff: TEST_DIFF });
  assert.equal(prose.ok, true);
  const none = mutationRecordReport({ body: "Mutation: none \u2014 a rename, no behaviour", diff: TEST_DIFF });
  assert.deepEqual(none, { ok: true, line: "MUTATION: NONE -> a rename, no behaviour" });
  assert.equal(mutationRecordReport({ body: "Mutation: none -- a rename", diff: TEST_DIFF }).ok, true,
    "the ASCII spelling the row wrote is accepted too");
  const bare = mutationRecordReport({ body: "Mutation: none", diff: TEST_DIFF });
  assert.match(bare.line, /^MUTATION: MISSING \(printed, not failing\)/, "a `none` with no reason is still not a record: it is the printed omission");
  assert.equal(bare.ok, true, "and a11ign/a11ign#3282 stopped it failing");
});

test("#2305: a diff with no test file owes nothing, and a body with no `Mutation:` still passes it", () => {
  const report = mutationRecordReport({ body: "Closes #1", diff: SOURCE_DIFF });
  assert.deepEqual(report, { ok: true, line: "MUTATION: NOT REQUIRED -- no test file in the diff" });
  assert.equal(mutationRecordReport({ body: null, diff: SOURCE_DIFF }).ok, true);
});

test("#2305: two `Mutation:` headers fail rather than pick one", () => {
  const report = mutationRecordReport({ body: "Mutation: a\n\nMutation: b", diff: TEST_DIFF });
  assert.equal(report.ok, false);
  assert.match(report.line, /^MUTATION: DUPLICATE/);
});

test("#2305: a diff this job could not read is UNCHECKED -- loud, and not a failure", () => {
  const report = mutationRecordReport({ body: "", diff: { ok: false, why: "git said: boom" } });
  assert.equal(report.ok, true);
  assert.match(report.line, /^MUTATION: UNCHECKED .*git said: boom/);
});

test("#2305: the diff is the PR's OWN files -- HEAD^1..HEAD of the merge commit, not what the base did since", () => {
  withGitSandbox(({ dir, run, commit }) => {
    mergedPullRequest(dir, run, commit);
    const reading = changedFilesOfThisPullRequest(dir);
    // `added` is ADR 0044's: the same own-files diff narrowed to additions, which is where the acceptance file is looked for.
    assert.deepEqual(reading, { ok: true, files: ["src/x.mjs", "src/x.test.ts"], added: ["src/x.mjs", "src/x.test.ts"] },
      "base-moved-on.test.ts landed on the base and is not this PR's to answer for");
  });
});

test("#2305: a HEAD that is not a merge commit is UNREADABLE, never a diff of only its last commit", () => {
  withGitSandbox(({ dir, run, commit }) => {
    mergedPullRequest(dir, run, commit);
    run(["checkout", "-q", "pr"]);
    run(["remote", "add", "origin", dir]); // so the deepening fetch succeeds and the merge test is what refuses
    const reading = changedFilesOfThisPullRequest(dir);
    assert.equal(reading.ok, false, "a non-merge HEAD is never read as the PR's diff");
    assert.match((reading as { why: string }).why, /not a parent-bearing merge: re-push or update the branch; a rerun reuses it/, "agent-org#1524: the why names the fix, not the state");
  });
});
