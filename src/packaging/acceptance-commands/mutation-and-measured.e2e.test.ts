/**
 * The command of `mutation-and-measured.test.ts` run as a program, and the contract that holds the in-memory checkout to git's answers.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { type PullRequestGit, pullRequestGitIn } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files.ts";
import { memoryPullRequestGit } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files-memory.test.support.ts";
import type { MemoryCheckout } from "../../acceptance-commands/acceptance-report-and-closure/pull-request-changed-files-memory.test.support.types.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { importHistory } from "../fixtures/git-history.ts";
import type { HistoryCommit } from "../fixtures/git-history.types.ts";

const SCRIPT = fileURLToPath(new URL("../../commands/specs/acceptance-commands-cli.ts", import.meta.url));
const FENCE = "```";
const EM_DASH = "\u{2014}";
const ACCEPTANCE_FILE = ".acceptance/agent~pr.md";

/** A base, a branch that adds a test, a source file and an acceptance file, changes one and deletes one, the base moving on, then the merge commit `checkout` builds. */
const MERGED_PULL_REQUEST: readonly HistoryCommit[] = [
  { ref: "refs/heads/main", message: "base", files: { "base.txt": "base\n", "src/kept.ts": "kept\n", "src/gone.test.ts": "gone\n" } },
  { ref: "refs/heads/pr", message: "pr work", from: 1, files: { "src/x.test.ts": "t\n", "src/x.mjs": "x\n", "src/kept.ts": "changed\n", [ACCEPTANCE_FILE]: "a\n" }, remove: ["src/gone.test.ts"] },
  { ref: "refs/heads/main", message: "base moves on", files: { "base-moved-on.test.ts": "m\n" } },
  { ref: "refs/heads/merge-ref", message: "merge", from: 3, merge: 2, files: { "src/x.test.ts": "t\n", "src/x.mjs": "x\n", "src/kept.ts": "changed\n", [ACCEPTANCE_FILE]: "a\n" }, remove: ["src/gone.test.ts"] },
];

const environment = () => sandboxGitEnvironment();
const origin = temporaryDirectoryForFile("changed-files-origin-");
importHistory(origin, MERGED_PULL_REQUEST);
execFileSync("git", ["checkout", "-q", "-f", "merge-ref"], { cwd: origin, env: environment() });

/** `HEAD` of the merge, its changes, as data: what the stand-in is held to. */
const MERGED: MemoryCheckout = { parents: 2, changes: [["A", ACCEPTANCE_FILE], ["D", "src/gone.test.ts"], ["M", "src/kept.ts"], ["A", "src/x.mjs"], ["A", "src/x.test.ts"]] };

function assertSameAnswers(real: PullRequestGit, memory: PullRequestGit): void {
  assert.equal(memory.parentCount(), real.parentCount());
  for (const filter of ["ACMR", "A"]) assert.deepEqual(memory.changed(filter), real.changed(filter), `--diff-filter=${filter}`);
}

test("contract: a merge commit answers its two parents and its own changes, and not what the base did since", () => {
  assertSameAnswers(pullRequestGitIn(origin), memoryPullRequestGit(MERGED));
  assert.deepEqual(pullRequestGitIn(origin).changed("A"), [ACCEPTANCE_FILE, "src/x.mjs", "src/x.test.ts"]);
});

test("contract: a depth-1 checkout holds no parent until it is deepened", () => {
  const shallow = join(temporaryDirectory("changed-files-shallow-"), "clone");
  execFileSync("git", ["clone", "-q", "--depth=1", `file://${origin}`, shallow], { env: environment() });
  const [real, memory] = [pullRequestGitIn(shallow), memoryPullRequestGit({ ...MERGED, parents: 0, afterDeepen: 2 })];
  assert.equal(memory.parentCount(), real.parentCount());
  real.deepen();
  memory.deepen();
  assertSameAnswers(real, memory);
});

test("contract: a checkout that cannot fetch throws", () => {
  assert.throws(() => pullRequestGitIn(origin).deepen(), /git fetch --deepen=1 origin/);
  assert.throws(() => memoryPullRequestGit(MERGED).deepen(), /origin/);
});

test("#2305: `main()` is WIRED -- a missing record is PRINTED and exits 0 (a11ign/a11ign#3282), a duplicate exits 1", () => {
  const base = `Acceptance: none ${EM_DASH} the test is the check\n\nCloses: none ${EM_DASH} test\n`;
  const missing = job(base);
  assert.equal(missing.status, 0, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /MUTATION: MISSING \(printed, not failing\)/);
  const written = job(`${base}\nMutation: none ${EM_DASH} a fixture rename\n`);
  assert.equal(written.status, 0, written.stdout + written.stderr);
  assert.match(written.stdout, /MUTATION: NONE/);
  const twice = job(`${base}\nMutation: npm run mutate\n\nMutation: none ${EM_DASH} again\n`);
  assert.equal(twice.status, 1, "POSITIVE CONTROL: the job still fails on a body it cannot read as one record");
  assert.match(twice.stdout, /MUTATION: DUPLICATE/);
});

const job = (body: string) => {
  mkdirSync(dirname(join(origin, ACCEPTANCE_FILE)), { recursive: true });
  writeFileSync(join(origin, ACCEPTANCE_FILE), body);
  return spawnSync(process.execPath, [SCRIPT], { cwd: origin, encoding: "utf8", env: sandboxGitEnvironment({ PR_BODY: body }) });
};
const run = (body: string) => spawnSync(process.execPath, [SCRIPT], { cwd: origin, encoding: "utf8", env: sandboxGitEnvironment({ PR_BODY: body }) });

const measuredBody = (inside: string) => `Closes #1\n\n## Measured\n\n${FENCE}\n${inside}\n${FENCE}\n\n## What changes\n`;

test("#2308: the CLI reads the verdict -- a malformed section exits 1 and prints its line", () => {
  const bad = run(`Closes #1\n\nAcceptance: none ${EM_DASH} nothing to run\n\n${measuredBody("$ git ls-files | wc -l")}`);
  assert.match(bad.stdout, /MEASURED: MALFORMED/);
  assert.equal(bad.status, 1);
  const good = run(`Closes #1\n\nAcceptance: none ${EM_DASH} nothing to run\n\n${measuredBody("$ git ls-files | wc -l\n412")}`);
  assert.match(good.stdout, /MEASURED: RECORDED/);
});
