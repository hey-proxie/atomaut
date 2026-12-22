/**
 * Split out of `src/packaging/acceptance-commands.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: FENCE, FLEET_HEADING, NAMING_SPELLINGS, NOTHING_EXISTS, NO_PARSER, REAL_TWIN, SOURCE_DIFF, TEST_DIFF, TYPO, afterCd, classifyBehindCd, copiedIntoBoth, exists, knownTools, measuredBody, mergedPullRequest, trackedTestFileWithAbsentTypo.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { sandboxGitEnv } from "../lib/git-sandbox.ts";

import { RSTEST } from "./acceptance-commands.test.support-1.ts";

export /** Every spelling of "run this one file" that this repo's rows, scripts and CI use. */
const NAMING_SPELLINGS: Record<string, (file: string) => string> = {
  "rstest --include": (file) => `${RSTEST} --include ${file}`,
  "rstest --include=": (file) => `npx rstest run --include=${file}`,
  "assert-glob-not-empty --runner=rstest": (file) =>
    `node packages/guards/src/assert-glob-not-empty.mjs "${file}" --min=1 --run --runner=rstest`,
  "tsx --test (the regression control)": (file) => `npx tsx --test ${file}`,
};

export // #2305: A PR THAT CHANGES A TEST MUST CARRY A `Mutation:` RECORD, or `Mutation: none -- <reason>`.
// Positive control for every emptiness below: `TEST_DIFF` names a real test file and `testFilesAmong` is
// asserted to find it, so "no test in the diff" is never a verdict reached by an empty population.
const TEST_DIFF = { ok: true as const, files: ["packages/lab/src/packaging/x.test.ts", "README.md"] };

export const SOURCE_DIFF = { ok: true as const, files: ["packages/agent-org/src/x.mjs", "README.md"] };

export /** A base with one commit, a PR branch adding a test, base moving on, then the merge commit `checkout` builds. */
function mergedPullRequest(dir: string, run: (args: string[]) => string, commit: (message: string) => string,
  { acceptanceFile }: { acceptanceFile?: string } = {}) {
  const write = (name: string) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), name); };
  write("base.txt"); run(["add", "-A"]); commit("base");
  run(["branch", "-M", "main"]);
  run(["checkout", "-q", "-b", "pr"]);
  write("src/x.test.ts"); write("src/x.mjs");
  if (acceptanceFile) write(acceptanceFile); // agent-org#519: the body is no longer an acceptance source, so a caller that needs one has the PR ADD its file
  run(["add", "-A"]); commit("pr work");
  run(["checkout", "-q", "main"]);
  write("base-moved-on.test.ts"); run(["add", "-A"]); commit("base moves on");
  run(["checkout", "-q", "-b", "merge-ref"]);
  run(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge", "--no-ff", "-q", "-m", "merge", "pr"]);
}

export // #2308: a number in a PR body sits under `## Measured`, with its command and what it printed.
const FENCE = "```";

export const measuredBody = (inside: string) => `Closes #1\n\n## Measured\n\n${FENCE}\n${inside}\n${FENCE}\n\n## What changes\n`;

export const TYPO = "packages/agent-org/src/acceptance-commands.test.ts";

export const REAL_TWIN = "packages/agent-org/src/packaging/acceptance-commands.test.ts";

export /** A row whose Region and Acceptance BOTH carry `path` -- the copy-paste shape the row is about. */
function copiedIntoBoth(path: string, extra = "") {
  return `## Region\n\n${FENCE}\n${path}\n${FENCE}\n\n## Acceptance\n\n${FENCE}bash\nnpx tsx --test ${path}\n${FENCE}\n${extra}`;
}

export const NOTHING_EXISTS = { exists: () => false, trackedDirs: ["packages"], regionEntries: [TYPO] };

export /**
 * A test file the project tracks right now, and where its basename is NOT spelled at `packages/agent-org/src/`.
 * Found rather than named: the file this test used to name travelled out of the project (#2975, #3094), and a
 * path named here would go stale the next time the project moves a test. The project is the fixture's git checkout (#3233).
 */
function trackedTestFileWithAbsentTypo() {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8", env: sandboxGitEnv() }).split("\n");
  const twin = tracked.find((file) => /^packages\/(lab|guards|control)\/.*\.test\.ts$/.test(file)
    && existsSync(file) && !existsSync(`packages/agent-org/src/${basename(file)}`));
  assert.ok(twin, "POSITIVE CONTROL: the project tracks at least one test file under lab, guards or control");
  return { twin, typo: `packages/agent-org/src/${basename(twin)}` };
}

export /**
 * #2175: THE ROW'S OWN ANSWER TO "Does the acceptance need the fleet or the lab?" IS READ, AND ONLY WHEN IT
 * IS UNAMBIGUOUS.
 *
 * The forms below are the ones the filed population uses -- measured 2026-09-25 over the 400 most recent
 * rows (151 carry the section): the template's own three dropdown lines, a bold-led `**No.**`, and the
 * `**Neither.**` / `**Both**` / `The lab only` prose the template does not offer. NAMED, not inferred: the
 * first word decides, from a short list somebody chose, because a reader that guesses at prose is the
 * lane deriver's own defect (#1241) moved one section along.
 */
const FLEET_HEADING = "## Does the acceptance need the fleet or the lab?\n\n";

export // The fixtures' directories are throwaway temp directories, not the control plane's checkout, so the command is
// assembled here rather than written as a literal `cd <dir>` that `control-plane-checkout-is-one-fact.test.ts`
// reads as a second spelling of the checkout.
const afterCd = (dir: string, command: string) => ["cd", dir, "&&", command].join(" ");

export // `cd`'s own exit code proves nothing; the command after the `&&` is the thing that runs. Every tail below is
// classified bare AND behind a `cd`, because "unchanged" is a reading to be made, not an absence to be assumed.
const knownTools = new Set(["node", "npm", "echo"]);

export const exists = (token: string) => knownTools.has(token);

export const classifyBehindCd = (tail: string, deps: Parameters<typeof classifyCommand>[1] = {}) => ({
  bare: classifyCommand(tail, { commandExists: exists, ...deps }),
  behindCd: classifyCommand(afterCd(tmpdir(), tail), { commandExists: exists, ...deps }),
});

export const NO_PARSER = { typescript: null, rejected: "`typescript` with the JS compiler API is a peer dependency of atomaut and none was usable: add it with `pnpm add -D typescript` (5 or 6). Rejected: the project (`/scratch`): Cannot find module 'typescript'" };
