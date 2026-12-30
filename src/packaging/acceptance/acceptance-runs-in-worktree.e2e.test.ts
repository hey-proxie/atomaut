/**
 * a11ign/agent-org#859 (a11ign#4957, cause 2): AN ACCEPTANCE RUNS IN THE CLAIMED WORKTREE.
 *
 * `execSync` was given no `cwd`, so a command ran wherever `pr:open` was started, and the rows' own `cd <primary checkout> && ...` read
 * the PRIMARY checkout, which carries the change only after the merge. Every test here runs the real runner in a CHILD process whose working
 * directory is a real linked worktree of a throwaway repository, because the working directory is the thing under test and an in-process
 * call would only ever see this test's own. A sibling directory that only starts with the primary's name is not inside the primary checkout, so a leading `cd` into it runs as written.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";

const SRC = new URL("../../", import.meta.url);
const ACCEPTANCE_COMMANDS = new URL("acceptance-commands/suite-and-checkout-commands/acceptance-command-runner.ts", SRC).href;
const ACCEPTANCE_CLOSURE = new URL("acceptance-commands/acceptance-report-and-closure/command-line-checks.ts", SRC).href;
const PR_OPEN = new URL("pulls/pr-open.ts", SRC).href;

function initRepository(directory: string): void {
  mkdirSync(join(directory, "sub"), { recursive: true });
  writeFileSync(join(directory, "sub", "kept.txt"), "x\n");
  fixtureGit(directory, "init", "-q", "-b", "main");
  fixtureGit(directory, "add", ".");
  fixtureGit(directory, "commit", "-q", "-m", "init");
}

const { root, primary, worktree, elsewhere, runner } = (() => {
  const systemTemporary = tmpdir();
  const root = realpathSync(mkdtempSync(join(systemTemporary, "acceptance-worktree-")));
  const primary = join(root, "primary");
  const worktree = join(root, "wt");
  const elsewhere = join(root, "elsewhere");
  initRepository(primary);
  cpSync(primary, elsewhere, { recursive: true });
  fixtureGit(primary, "worktree", "add", "-q", "-b", "agent/x-1", worktree);
  writeFileSync(join(worktree, "only-in-worktree.test.ts"), "");
  const runner = join(root, "runner.mjs");
  writeFileSync(runner, `import { runAcceptanceCommand } from ${JSON.stringify(ACCEPTANCE_COMMANDS)};
import { testFileArgumentsResolve } from ${JSON.stringify(ACCEPTANCE_CLOSURE)};
import { checkBody } from ${JSON.stringify(PR_OPEN)};
const [mode, arg] = process.argv.slice(2);
if (mode === "run") process.exitCode = runAcceptanceCommand(arg);
else if (mode === "resolve") console.log(JSON.stringify(testFileArgumentsResolve(arg)));
else if (mode === "pr-open") {
  // ADR 0044: the Acceptance is read from the file the pull request ADDS, so the diff names one and \`readFile\` hands it back.
  const file = ".acceptance/agent~x-1.md";
  for (const line of checkBody("Closes: none -- a fixture", { diff: { ok: true, files: [file], added: [file] }, readFile: () => arg }).lines) console.log(line);
}
`);
  return { root, primary, worktree, elsewhere, runner };
})();

after(() => rmSync(root, { recursive: true, force: true }));

function inDirectory(cwd: string, mode: "run" | "resolve" | "pr-open", argument: string) {
  const child = spawnSync(process.execPath, [runner, mode, argument], { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
  return { status: child.status, lines: child.stdout.split("\n").filter(Boolean), stderr: child.stderr };
}

test("git started by the fixture helper has its own upkeep off, so nothing changes a repository while it is copied", () => {
  assert.deepEqual(fixtureGit(primary, "config", "--get-regexp", "^(maintenance|gc)[.]auto$").trim().split("\n"), ["maintenance.auto false", "gc.auto 0"]);
});

test("an Acceptance that prints its own cwd prints the worktree's top level, from the top and from a subdirectory", () => {
  const top = inDirectory(worktree, "run", "pwd");
  assert.deepEqual([top.status, top.lines], [0, [worktree]], top.stderr);
  mkdirSync(join(worktree, "sub"), { recursive: true });
  const sub = inDirectory(join(worktree, "sub"), "run", "pwd");
  assert.deepEqual([sub.status, sub.lines], [0, [worktree]], sub.stderr);
});

test("POSITIVE CONTROL: a leading `cd` into the primary checkout is run in the worktree, and the first line says so", () => {
  const ran = inDirectory(worktree, "run", `cd ${primary} && pwd`);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.lines[0], /^RUN-IN-WORKTREE: a leading `cd .*primary` is into the primary checkout .*run in this worktree .*`cd \.`$/);
  assert.ok(ran.lines[0].includes(primary) && ran.lines[0].includes(worktree), ran.lines[0]);
  assert.deepEqual(ran.lines.slice(1), [worktree]);
});

test("started in the primary checkout itself, the `cd` is the run's own directory and there is no line", () => {
  const ran = inDirectory(primary, "run", `cd ${primary} && pwd`);
  assert.deepEqual([ran.status, ran.lines], [0, [primary]], ran.stderr);
});

test("a subdirectory of the primary checkout, quoted, and the `bash -c '...'` spelling, each land in the worktree's", () => {
  const quoted = inDirectory(worktree, "run", `cd "${primary}/sub" && ls`);
  assert.deepEqual(quoted.lines.slice(1), ["kept.txt"], quoted.stderr);
  const wrapped = inDirectory(worktree, "run", `bash -c 'cd ${primary}/sub && pwd'`);
  assert.deepEqual(wrapped.lines.slice(1), [join(worktree, "sub")], wrapped.stderr);
  assert.match(wrapped.lines[0], /^RUN-IN-WORKTREE: .*`cd \.\/sub`$/);
});

test("the exit code of the command is the runner's, rewritten or not", () => {
  assert.equal(inDirectory(worktree, "run", `cd ${primary} && exit 7`).status, 7);
  assert.equal(inDirectory(worktree, "run", "exit 3").status, 3);
});

test("REFUTATION: what is not a leading cd into this repository's primary checkout runs exactly as written", () => {
  const other = inDirectory(worktree, "run", `cd ${elsewhere} && pwd`);
  assert.deepEqual(other.lines, [elsewhere], other.stderr);
  const later = inDirectory(worktree, "run", `true && cd ${primary} && pwd`);
  assert.deepEqual(later.lines, [primary], later.stderr);
  const prose = inDirectory(worktree, "run", `echo "cd ${primary} && pwd"`);
  assert.deepEqual(prose.lines, [`cd ${primary} && pwd`], prose.stderr);
  const sibling = `${primary}-2`;
  mkdirSync(sibling);
  const lookalike = inDirectory(worktree, "run", `cd ${sibling} && pwd`);
  assert.deepEqual(lookalike.lines, [sibling], lookalike.stderr);
});

test("the file check before the run looks a named test file up in the worktree, where the command will run", () => {
  const command = `cd ${primary} && tsx --test only-in-worktree.test.ts`;
  assert.deepEqual(JSON.parse(inDirectory(worktree, "resolve", command).lines[0]), { ok: true });
  assert.deepEqual(JSON.parse(inDirectory(primary, "resolve", command).lines[0]), { ok: false, missing: ["only-in-worktree.test.ts"] });
});

test("`pr:open`'s own check runs the Acceptance in the worktree, with the line, through the same runner", () => {
  const file = `Acceptance:\n\n\`\`\`bash\ncd ${primary} && node -p 'process.cwd()'\n\`\`\`\n`;
  const checked = inDirectory(worktree, "pr-open", file);
  const at = checked.lines.findIndex((line) => line.startsWith("RUN-IN-WORKTREE: "));
  assert.ok(at !== -1, `no rewrite line in:\n${checked.lines.join("\n")}\n${checked.stderr}`);
  assert.equal(checked.lines[at + 1], worktree, checked.lines.join("\n"));
});
