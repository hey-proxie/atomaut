/**
 * The Mutation record for a diff, the check of a merge commit, and the Measured section. The command itself, and git's side of the merge check, are in `mutation-and-measured.e2e.test.ts`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { measuredSectionReport, mutationRecordReport, testFilesAmong } from "../../acceptance-commands/acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import { changedFilesOfThisPullRequest } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files.ts";
import { memoryPullRequestGit } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files-memory.test.support.ts";
import type { MemoryCheckout } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files-memory.test.support.types.ts";
import type { WhyReading } from "./mutation-and-measured.types.ts";

const FENCE = "```";
const EM_DASH = "\u{2014}";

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
  const none = mutationRecordReport({ body: `Mutation: none ${EM_DASH} a rename, no behaviour`, diff: TEST_DIFF });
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

/** The merge commit of a pull request that adds a test and a source file and changes one that was there. */
const MERGED: MemoryCheckout = { parents: 2, changes: [["A", "src/x.mjs"], ["A", "src/x.test.ts"], ["M", "src/kept.ts"], ["D", "src/gone.test.ts"]] };

const readingOf = (checkout: MemoryCheckout) => changedFilesOfThisPullRequest("/checkout", memoryPullRequestGit(checkout));

test("#2305: the diff is the PR's OWN files -- HEAD^1..HEAD of the merge commit, not what the base did since", () => {
  assert.deepEqual(readingOf(MERGED), { ok: true, files: ["src/kept.ts", "src/x.mjs", "src/x.test.ts"], added: ["src/x.mjs", "src/x.test.ts"] },
    "a changed file is not an added one, and a deleted file is neither");
});

test("#2305: a HEAD that is not a merge commit is UNREADABLE, never a diff of only its last commit", () => {
  const reading = readingOf({ ...MERGED, parents: 1, afterDeepen: 1 });
  assert.equal(reading.ok, false, "a non-merge HEAD is never read as the PR's diff");
  assert.match((reading as WhyReading).why, /not a parent-bearing merge: re-push or update the branch; a rerun reuses it/, "agent-org#1524: the why names the fix, not the state");
});

test("a depth-1 checkout is deepened and then read", () => {
  assert.deepEqual(readingOf({ ...MERGED, parents: 0, afterDeepen: 2 }), readingOf(MERGED));
});

test("a git that cannot answer is UNREADABLE with what it said, never an empty diff", () => {
  const reading = readingOf({ ...MERGED, parents: 0 });
  assert.deepEqual(reading, { ok: false, why: "git said: fatal: 'origin' does not appear to be a git repository" });
});

const measuredBody = (inside: string) => `Closes #1\n\n## Measured\n\n${FENCE}\n${inside}\n${FENCE}\n\n## What changes\n`;

test("#2308: THE ROW'S OWN FAILING TEST -- a `## Measured` fence with a command and no output is MALFORMED, and one with the output pasted passes", () => {
  const bare = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l"));
  assert.equal(bare.ok, false);
  assert.match(bare.line, /^MEASURED: MALFORMED/);
  const pasted = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l\n25"));
  assert.deepEqual(pasted, { ok: true, line: "MEASURED: RECORDED" });
});

function assertAbsentMeasuredSectionPasses(body: string | null): void {
  const report = measuredSectionReport(body);
  assert.equal(report.ok, true, `${JSON.stringify(body)} must pass`);
  assert.match(report.line, /^MEASURED: NOT DECLARED/);
}

test("#2308: the absence of the section is not a refusal -- it is the reviewer's cue that nothing is claimed", () => {
  for (const body of ["Closes #1\n\n25 merged pull requests", "", null]) {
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
