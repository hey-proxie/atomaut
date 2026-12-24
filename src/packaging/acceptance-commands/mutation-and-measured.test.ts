/**
 * The Mutation record for a diff, the check of a merge commit, and the Measured section.
 */

import { after, test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { testFilesAmong, mutationRecordReport, changedFilesOfThisPullRequest, measuredSectionReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { withGitSandbox, sandboxGitEnv } from "../../lib/git-sandbox.ts";
import { startFixtureProject, FENCE } from "./acceptance-commands-fixture.ts";

const THIS_FILE = fileURLToPath(import.meta.url);

const TOOL_SRC = resolve(THIS_FILE, "..", "..", "..");

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

const TEST_DIFF = { ok: true as const, files: ["packages/lab/src/packaging/x.test.ts", "README.md"] };

const SOURCE_DIFF = { ok: true as const, files: ["packages/agent-org/src/x.mjs", "README.md"] };

test("#2305: testFilesAmong finds every test-file shape this repo writes, and no source file", () => {
  assert.deepEqual(testFilesAmong(TEST_DIFF.files), ["packages/lab/src/packaging/x.test.ts"],
    "the positive control: the population the rest of this block relies on is not empty");
  const shapes = ["a/b.test.mjs", "packages/scorer/tests/test_vague_link_context.py", "a/b_test.py", "a/b.test.js"];
  assert.deepEqual(testFilesAmong(shapes), shapes);
  assert.deepEqual(testFilesAmong(["a/test-support/helper.ts", "a/contest.ts", "a/latest.mjs"]), []);
});

function assertEmptyMutationPrintedNotFailing(body: string): void {
  const report = mutationRecordReport({ body, diff: TEST_DIFF });
  assert.equal(report.ok, true, `${JSON.stringify(body)} is paperwork, and paperwork no longer fails a pull request`);
  assert.match(report.line, /^MUTATION: MISSING \(printed, not failing\)/);
  assert.match(report.line, /x\.test\.ts/, "still names the test file that owes the record");
}

test("a11ign/a11ign#3282: a diff with a test and an empty `Mutation:` is MISSING, PRINTED, and does NOT fail", () => {
  for (const body of ["Closes #1\n\nMutation:\n\n## What changes", "Closes #1", "Mutation: none",
    "Mutation: <!-- what you broke -->"]) {
    assertEmptyMutationPrintedNotFailing(body);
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

/**
 * A base with one commit, a PR branch adding a test, base moving on, then the merge commit `checkout` builds.
 * The PR body is not an acceptance source, so a caller that needs one has the PR add its file.
 * @param options the PR to build: its repository, its git runner and committer, and the acceptance file it adds
 * @param options.dir the empty repository the history is built in
 * @param options.run runs one git command in dir with these arguments and returns its output
 * @param options.commit commits everything staged with this message
 * @param options.acceptanceFile the acceptance file the PR adds, when a caller needs one
 */
function mergedPullRequest({ dir, run, commit, acceptanceFile }: { dir: string; run: (args: string[]) => string; commit: (message: string) => string; acceptanceFile?: string }) {
  const write = (name: string) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), name); };
  write("base.txt"); run(["add", "-A"]); commit("base");
  run(["branch", "-M", "main"]);
  run(["checkout", "-q", "-b", "pr"]);
  write("src/x.test.ts"); write("src/x.mjs");
  if (acceptanceFile) write(acceptanceFile);
  run(["add", "-A"]); commit("pr work");
  run(["checkout", "-q", "main"]);
  write("base-moved-on.test.ts"); run(["add", "-A"]); commit("base moves on");
  run(["checkout", "-q", "-b", "merge-ref"]);
  run(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge", "--no-ff", "-q", "-m", "merge", "pr"]);
}

test("#2305: the diff is the PR's OWN files -- HEAD^1..HEAD of the merge commit, not what the base did since", () => {
  withGitSandbox(({ dir, run, commit }) => {
    mergedPullRequest({ dir, run, commit });
    const reading = changedFilesOfThisPullRequest(dir);
    assert.deepEqual(reading, { ok: true, files: ["src/x.mjs", "src/x.test.ts"], added: ["src/x.mjs", "src/x.test.ts"] },
      "base-moved-on.test.ts landed on the base and is not this PR's to answer for");
  });
});

test("#2305: a HEAD that is not a merge commit is UNREADABLE, never a diff of only its last commit", () => {
  withGitSandbox(({ dir, run, commit }) => {
    mergedPullRequest({ dir, run, commit });
    run(["checkout", "-q", "pr"]);
    run(["remote", "add", "origin", dir]);
    const reading = changedFilesOfThisPullRequest(dir);
    assert.equal(reading.ok, false, "a non-merge HEAD is never read as the PR's diff");
    assert.match((reading as { why: string }).why, /not a parent-bearing merge: re-push or update the branch; a rerun reuses it/, "agent-org#1524: the why names the fix, not the state");
  });
});

test("#2305: `main()` is WIRED -- a missing record is PRINTED and exits 0 (a11ign/a11ign#3282), a duplicate exits 1", () => {
  withGitSandbox(({ dir, run, commit }) => {
    const acceptanceFile = ".acceptance/agent~pr.md";
    mergedPullRequest({ dir, run, commit, acceptanceFile });
    const job = (body: string) => {
      writeFileSync(join(dir, acceptanceFile), body);
      return spawnSync("node",
        [new URL("../../specs/acceptance-commands.ts", import.meta.url).pathname],
        { cwd: dir, encoding: "utf8", env: sandboxGitEnv({ PR_BODY: body }) });
    };
    const base = "Acceptance: none \u2014 the test is the check\n\nCloses: none \u2014 test\n";
    const missing = job(base);
    assert.equal(missing.status, 0, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /MUTATION: MISSING \(printed, not failing\)/);
    const written = job(`${base}\nMutation: none \u2014 a fixture rename\n`);
    assert.equal(written.status, 0, written.stdout + written.stderr);
    assert.match(written.stdout, /MUTATION: NONE/);
    const twice = job(`${base}\nMutation: npm run mutate\n\nMutation: none \u2014 again\n`);
    assert.equal(twice.status, 1, "POSITIVE CONTROL: the job still fails on a body it cannot read as one record");
    assert.match(twice.stdout, /MUTATION: DUPLICATE/);
  });
});

const measuredBody = (inside: string) => `Closes #1\n\n## Measured\n\n${FENCE}\n${inside}\n${FENCE}\n\n## What changes\n`;

test("#2308: THE ROW'S OWN FAILING TEST -- a `## Measured` fence with a command and no output is MALFORMED, and one with the output pasted passes", () => {
  const bare = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l"));
  assert.equal(bare.ok, false);
  assert.match(bare.line, /^MEASURED: MALFORMED/);
  const pasted = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l\n25"));
  assert.deepEqual(pasted, { ok: true, line: "MEASURED: RECORDED" });
});

function assertAbsentMeasuredSectionPasses(body: string | null | undefined): void {
  const report = measuredSectionReport(body);
  assert.equal(report.ok, true, `${JSON.stringify(body)} must pass`);
  assert.match(report.line, /^MEASURED: NOT DECLARED/);
}

test("#2308: the absence of the section is not a refusal -- it is the reviewer's cue that nothing is claimed", () => {
  for (const body of ["Closes #1\n\n25 merged pull requests", "", null, undefined]) {
    assertAbsentMeasuredSectionPasses(body);
  }
});

test("#2308: prose under the heading is not a transcript, and neither is output pasted ABOVE its command", () => {
  assert.equal(measuredSectionReport("## Measured\n\n25 merged pull requests, I counted.\n").ok, false);
  assert.equal(measuredSectionReport(measuredBody("25\n$ gh pr list | wc -l")).ok, false,
    "the number sits above the command, which is how a reconstructed transcript looks");
  assert.equal(measuredSectionReport(measuredBody("$ git ls-files\n$ git ls-files | wc -l")).ok, false,
    "two commands in a row printed nothing here");
  assert.equal(measuredSectionReport(`## Measured\n\n$ git ls-files | wc -l\n412\n`).ok, false,
    "an unfenced pair is not the shape the Open-check rule reads");
});

test("#2308: unprompted commands count as commands, as in the Open-check rule", () => {
  assert.equal(measuredSectionReport(measuredBody("git ls-files | wc -l\n412")).ok, true);
  assert.equal(measuredSectionReport(measuredBody("$ echo hi\nhi")).ok, true, "a `$ ` prompt marks any first word");
});

test("#2308: a `# comment` inside the fence does not end the section, and the next heading does", () => {
  const withComment = measuredBody("# the population\n$ git ls-files | wc -l\n412");
  assert.equal(measuredSectionReport(withComment).ok, true);
  const runUnderAnotherHeading = `## Measured\n\nsee below\n\n## Evidence\n\n${FENCE}\n$ git ls-files | wc -l\n412\n${FENCE}\n`;
  assert.equal(measuredSectionReport(runUnderAnotherHeading).ok, false,
    "a transcript under a DIFFERENT heading is not this section's");
});

test("#2308: only the heading declares it -- a `Measured:` prose line, or the template's own comment, does not", () => {
  assert.match(measuredSectionReport("Measured: 25 merged PRs").line, /^MEASURED: NOT DECLARED/);
  assert.match(measuredSectionReport("<!-- put it under\n## Measured\nwith the command -->\n").line, /^MEASURED: NOT DECLARED/);
  assert.equal(measuredSectionReport("### Measured at abc123\n\nnothing").ok, true,
    "a heading that merely begins with the word is another section (`Measured at ...` names no declaration)");
});

test("#2308: two `## Measured` sections fail rather than pick one", () => {
  const twice = `${measuredBody("$ echo a\na")}\n## Measured\n\n${FENCE}\n$ echo b\nb\n${FENCE}\n`;
  const report = measuredSectionReport(twice);
  assert.equal(report.ok, false);
  assert.match(report.line, /^MEASURED: DUPLICATE/);
});

test("#2308: the CLI reads the verdict -- a malformed section exits 1 and prints its line", () => {
  const run = (body: string) => spawnSync(process.execPath, [join(TOOL_SRC, "specs/acceptance-commands.ts")],
    { encoding: "utf8", env: { ...process.env, PR_BODY: body } });
  const bad = run(`Closes #1\n\nAcceptance: none \u2014 nothing to run\n\n${measuredBody("$ git ls-files | wc -l")}`);
  assert.match(bad.stdout, /MEASURED: MALFORMED/);
  assert.equal(bad.status, 1);
  const good = run(`Closes #1\n\nAcceptance: none \u2014 nothing to run\n\n${measuredBody("$ git ls-files | wc -l\n412")}`);
  assert.match(good.stdout, /MEASURED: RECORDED/);
});
