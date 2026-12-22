/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 20) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { measuredSectionReport } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  acceptancePathsReason, declaredNewFiles, unresolvedAcceptancePaths,
} from "../acceptance-commands/suite-and-checkout-commands.ts";
import { withGitSandbox, sandboxGitEnv } from "../lib/git-sandbox.ts";

import {
  FENCE, NOTHING_EXISTS, REAL_TWIN, TYPO, copiedIntoBoth, measuredBody, mergedPullRequest,
  trackedTestFileWithAbsentTypo,
} from "./acceptance-commands.test.support-2.ts";
import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, REAL_FILE, SKIP_FIXTURE, TOOL_SRC, fixtureProjectFiles,
  trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2305: `main()` is WIRED -- a missing record is PRINTED and exits 0 (a11ign/a11ign#3282), a duplicate exits 1", () => {
  withGitSandbox(({ dir, run, commit }) => {
    // agent-org#519: the body is no longer an acceptance source. The PR adds `.acceptance/agent~pr.md` (so the diff names it), and each job
    // writes the text this test means the Acceptance to be (the body it already used) over it in the working tree, which is where the reader reads.
    const acceptanceFile = ".acceptance/agent~pr.md";
    mergedPullRequest(dir, run, commit, { acceptanceFile });
    const job = (body: string) => {
      writeFileSync(join(dir, acceptanceFile), body);
      return spawnSync("node",
        [new URL("../acceptance-commands.ts", import.meta.url).pathname],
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

test("#2308: THE ROW'S OWN FAILING TEST -- a `## Measured` fence with a command and no output is MALFORMED, and one with the output pasted passes", () => {
  const bare = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l"));
  assert.equal(bare.ok, false);
  assert.match(bare.line, /^MEASURED: MALFORMED/);
  const pasted = measuredSectionReport(measuredBody("$ gh pr list --state merged | wc -l\n25"));
  assert.deepEqual(pasted, { ok: true, line: "MEASURED: RECORDED" });
});

test("#2308: the absence of the section is not a refusal -- it is the reviewer's cue that nothing is claimed", () => {
  for (const body of ["Closes #1\n\n25 merged pull requests", "", null, undefined]) {
    const report = measuredSectionReport(body);
    assert.equal(report.ok, true, `${JSON.stringify(body)} must pass`);
    assert.match(report.line, /^MEASURED: NOT DECLARED/);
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
  const run = (body: string) => spawnSync(process.execPath, [join(TOOL_SRC, "acceptance-commands.ts")],
    { encoding: "utf8", env: { ...process.env, PR_BODY: body } });
  const bad = run(`Closes #1\n\nAcceptance: none \u2014 nothing to run\n\n${measuredBody("$ git ls-files | wc -l")}`);
  assert.match(bad.stdout, /MEASURED: MALFORMED/);
  assert.equal(bad.status, 1);
  const good = run(`Closes #1\n\nAcceptance: none \u2014 nothing to run\n\n${measuredBody("$ git ls-files | wc -l\n412")}`);
  assert.match(good.stdout, /MEASURED: RECORDED/);
});

test("#2192: an absent path the Region excuses is REFUSED when a tracked file bears its basename, and the refusal NAMES that file", () => {
  const twins = [REAL_TWIN, "packages/guards/src/unrelated.mjs"];
  const reason = acceptancePathsReason(copiedIntoBoth(TYPO), "row-file", { ...NOTHING_EXISTS, trackedFiles: twins });
  assert.ok(reason, "the copy in the Region must not vouch for a path a tracked file of the same name contradicts");
  assert.ok(reason.includes(REAL_TWIN), "the refusal must name the tracked candidate, not describe it");
  assert.ok(!reason.includes("unrelated.mjs"), "and only the files that bear the name");
  assert.match(reason, /FIX THE SPELLING/, "arm one");
  assert.match(reason, /`New-file: <path>`/, "arm two: the way through for a genuine second file of that name");
  assert.match(reason, /^row-file: /);
});

test("#2192 NEGATIVE CONTROL: a Region-excused absent path whose basename NO tracked file bears still files", () => {
  // A fix that refuses every Region-excused absent path passes the positive test above and fails this one.
  const tracked = [REAL_TWIN, "packages/guards/src/unrelated.mjs"];
  assert.equal(acceptancePathsReason(copiedIntoBoth("packages/agent-org/src/brand-new-file.test.ts"), "row-file",
    { ...NOTHING_EXISTS, regionEntries: ["packages/agent-org/src/brand-new-file.test.ts"], trackedFiles: tracked }), null);
});

test("#2192: the twin is found by BASENAME, never by directory -- a neighbour in the same directory is no twin", () => {
  // MUTATION TARGET. Match on the absent path's DIRECTORY instead and this control fires while the
  // different-directory refusal above goes quiet: the misremembered thing is the directory itself.
  const sameDirectoryOtherName = ["packages/agent-org/src/some-other-module.test.ts"];
  assert.equal(acceptancePathsReason(copiedIntoBoth(TYPO), "row-file",
    { ...NOTHING_EXISTS, trackedFiles: sameDirectoryOtherName }), null);
});

test("#2192: `New-file: <path>` declares the intent, and only for the path it names", () => {
  const tracked = [REAL_TWIN];
  const declared = copiedIntoBoth(TYPO, `\nNew-file: ${TYPO}\n`);
  assert.equal(acceptancePathsReason(declared, "row-file", { ...NOTHING_EXISTS, trackedFiles: tracked }), null,
    "a row really creating a second file of that name says so and files");
  const wrongPath = copiedIntoBoth(TYPO, "\nNew-file: packages/somewhere/else.test.ts\n");
  assert.ok(acceptancePathsReason(wrongPath, "row-file", { ...NOTHING_EXISTS, trackedFiles: tracked }),
    "a declaration for ANOTHER path excuses nothing here");
});

test("#2192: `declaredNewFiles` reads the plain, bold, backticked and reasoned forms, and every line", () => {
  assert.deepEqual(declaredNewFiles("New-file: a/b.ts"), ["a/b.ts"]);
  assert.deepEqual(declaredNewFiles("**New-file:** `a/b.ts`"), ["a/b.ts"]);
  assert.deepEqual(declaredNewFiles("New-file: a/b.ts -- a second reader beside the first"), ["a/b.ts"]);
  assert.deepEqual(declaredNewFiles("x\nNew-file: a/b.ts\n\nNew-file: c/d.ts\n"), ["a/b.ts", "c/d.ts"]);
  assert.deepEqual(declaredNewFiles("a prose mention of New-file: a/b.ts mid-sentence\nNew-file:\n"), [],
    "a bare label, or one that does not open its line, declares nothing");
});

test("#2192: several tracked twins are ALL named -- ambiguity is not guessed at", () => {
  const both = ["packages/a/x.test.ts", "packages/b/x.test.ts"];
  const hits = unresolvedAcceptancePaths(copiedIntoBoth("packages/c/x.test.ts"),
    { ...NOTHING_EXISTS, regionEntries: ["packages/c/x.test.ts"], trackedFiles: both });
  assert.deepEqual(hits.map((hit) => hit.twins), [both]);
});

test("#2192: a path the Region does NOT cover keeps its original refusal, and the two halves can appear together", () => {
  const body = `## Region\n\n${FENCE}\n${TYPO}\n${FENCE}\n\n## Acceptance\n\n${FENCE}bash\n`
    + `npx tsx --test ${TYPO} packages/agent-org/src/typo-not-declared.test.ts\n${FENCE}\n`;
  const reason = acceptancePathsReason(body, "row-file", { ...NOTHING_EXISTS, trackedFiles: [REAL_TWIN] })!;
  assert.match(reason, /neither exist in this checkout nor appear in this row's `## Region`: `packages\/agent-org\/src\/typo-not-declared\.test\.ts`/);
  assert.match(reason, /excused only by this row's own `## Region`/);
});

test("#2192: a path that EXISTS is never refused for having a twin", () => {
  assert.equal(acceptancePathsReason(copiedIntoBoth(TYPO), "row-file",
    { ...NOTHING_EXISTS, exists: () => true, trackedFiles: [REAL_TWIN] }), null);
});

test("#2192: on a REAL tree, #2068's own body is refused and names the real test file", { skip: SKIP_FIXTURE }, () => {
  assert.ok(existsSync(REAL_FILE), "this test reads a real tree with repo-relative paths, so it runs from the project root");
  const { twin, typo } = trackedTestFileWithAbsentTypo();
  const reason = acceptancePathsReason(copiedIntoBoth(typo), "row-file", { regionEntries: [typo] });
  assert.ok(reason?.includes(twin), `the refusal must name the tracked twin ${twin}; got ${reason}`);
});
