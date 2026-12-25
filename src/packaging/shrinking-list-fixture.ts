/**
 * What the tests of a committed list that only shrinks share: the list as it is at the base a change merges into, a sandbox branch that changes one, and this tree's ESLint over text a test hands it.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import type { GitSandbox } from "../lib/git-sandbox.ts";
import { pinGitCli } from "../lib/pin-git.ts";
import type { PinGit } from "../lib/pin-git.types.ts";
import { resolveBase, TOOL_REPO_ENV } from "../lib/pin-ratchet.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";

/** The checkout `ATOMAUT_TOOL_REPO` names where it is set, else this tree. `gh-call-inventory.ts` reads it the same way but is not imported, since it walks the tree. */
export const ROOT = process.env[TOOL_REPO_ENV] || fileURLToPath(new URL("../../", import.meta.url));

/** The reports of every case come back as one JSON text; node's 1 MiB default would cut it. */
const REPORT_BUFFER_BYTES = 16 * 1024 * 1024;

/** ESLint loads `eslint.config.ts` through jiti, which caches the compiled config under TMPDIR: each run gets a directory the test removes. */
export const eslintEnvironment = (): NodeJS.ProcessEnv => ({ ...process.env, TMPDIR: temporaryDirectory("shrinking-list-jiti-") });

/**
 * The text of `file` at `ref` in `repo`, null where that commit has no such file.
 * @param repo the checkout the commit is in
 * @param ref the commit
 * @param file the path from the root
 */
function textAt(repo: string, ref: string, file: string): string | null {
  const git = (args: string[]): string => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  if (git(["ls-tree", "--name-only", ref, "--", file]).trim() === "") return null;
  return git(["show", `${ref}:${file}`]);
}

/** What reading a base asks of git. A question git cannot answer throws, but for naming the base, which `resolveBase` answers as unreadable. */
export type BaseReads = Readonly<{ pin: PinGit; textAt: (repo: string, ref: string, file: string) => string | null }>;

export const gitBaseReads: BaseReads = { pin: pinGitCli, textAt };

/**
 * The text of `file` at the base that `repo`'s change merges into: `null` where the base has no such file yet, or why the base cannot be read.
 * A base with no such file is "none yet"; any other git failure throws, so a broken read is never judged as the weaker form.
 * @param repo the checkout whose change is judged
 * @param file the committed list's path from the root
 * @param env the environment the base is resolved under
 */
export const textAtBase = (repo: string, file: string, env: NodeJS.ProcessEnv = process.env): TextAtBase => textAtBaseFrom(gitBaseReads)(repo, file, env);

type TextAtBase = { text: string | null; ref: string } | { unreadable: string };

/**
 * {@link textAtBase} over what `reads` answers.
 * @param reads what answers for git
 */
export const textAtBaseFrom = (reads: BaseReads) => (repo: string, file: string, env: NodeJS.ProcessEnv): TextAtBase => {
  const base = resolveBase(repo, env, reads.pin);
  return "unreadable" in base ? base : { text: reads.textAt(repo, base.ref, file), ref: base.ref };
};

/**
 * `main` holds `file` with `text` and is `origin/main`; `branch` is checked out off it. Returns what rewrites the file on that branch.
 * @param box the sandbox repository the branch is made in
 * @param committed the list `main` starts with: its path and its text
 * @param committed.file the list's path from the root
 * @param committed.text the list's text on `main`
 * @param branch the name of the branch checked out off `main`
 */
export function branchOffList(box: GitSandbox, { file, text }: { file: string; text: string }, branch = "changes"): (text: string) => void {
  const write = (next: string): void => writeFileSync(join(box.dir, file), next);
  box.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  write(text);
  box.run(["add", "-A"]);
  box.commit("the list");
  box.run(["update-ref", "refs/remotes/origin/main", "main"]);
  box.run(["checkout", "-q", "-b", branch]);
  return write;
}

export type LintCase = { filePath: string; text: string };

/** A module that lints the cases it reads from stdin with the `ESLint` of `api`, running only `no-restricted-syntax`, and prints each case's messages. */
const runnerModule = (api: string): string => [
  `const { ESLint } = await import(${JSON.stringify(api)});`,
  "const { readFileSync } = await import('node:fs');",
  "const cases = JSON.parse(readFileSync(0, 'utf8'));",
  "const eslint = new ESLint({ cwd: process.cwd(), ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-syntax' });",
  "const out = [];",
  "for (const { filePath, text } of cases) out.push((await eslint.lintText(text, { filePath }))[0].messages.map((m) => m.message));",
  "process.stdout.write(JSON.stringify(out));",
].join("\n");

/**
 * The `no-restricted-syntax` reports for each case, linted by this tree's ESLint with its real `eslint.config.ts`, in one process so the config loads once.
 * Only that rule runs, so linting hundreds of files costs little more than parsing them.
 * @param cases the texts to lint, each with the path it is linted as
 */
export function restrictedSyntaxReports(cases: readonly LintCase[]): string[][] {
  const api = pathToFileURL(createRequire(join(ROOT, "package.json")).resolve("eslint")).href;
  const options = { cwd: ROOT, env: eslintEnvironment(), input: JSON.stringify(cases), encoding: "utf8" as const, maxBuffer: REPORT_BUFFER_BYTES };
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", runnerModule(api)], options)) as string[][];
}
