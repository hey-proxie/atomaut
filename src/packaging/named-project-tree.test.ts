/**
 * no-token: none -- runs rstest and `node --test` in temporary directories against a checkout made there; nothing here reaches `gh` or `herdr`
 *
 * HEY-76: A TEST RUN READS A CHECKOUT NAMED ON PURPOSE, AND CANNOT WRITE IT. `AGENT_ORG_TEST_PROJECT_TREE` names one, and the run is given a clone
 * of it (`src/test-host-project-tree.ts`). Each case here names a checkout made for it, runs a canary test under the real config's `globalSetup` and
 * `setupFiles` (or the `node --test` preload), and reads what the canary saw and what the run said of the checkout. The writer that goes round the
 * clone is the control: a sentinel that never fires would pass every other case. The last cases run the two real test files that need such a checkout.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { PROJECT_TREE_ENV } from "../test-host-project-tree.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const CONFIG_PATH = join(REPO, "scripts", "rstest", "rstest.config.ts");
const config: { globalSetup: string[]; setupFiles: string[] } | undefined = existsSync(CONFIG_PATH) ? (await import(pathToFileURL(CONFIG_PATH).href)).default : undefined;
const skip = config === undefined ? "scripts/rstest/rstest.config.ts is not laid out beside this file (ci.yml's agentOrg job copies no scripts/)" : undefined;
const PRELOAD = pathToFileURL(join(REPO, "src", "test-host-setup.ts")).href;
const FIXTURE = join(REPO, "src", "packaging", "fixtures", "project-tree");
/** The shape of a11ign's script that the pin in `ci-health-liveness.test.ts` matches. */
const CI_HEALTH_SCRIPT = `const WINDOW_DAYS = 7;
export const commentHeading = ({ date }) => \`## CI health, week of \${date}\`;
export const alreadyPosted = (commentBodies, heading) => commentBodies.some((body) => body.startsWith(heading));
export const headingOf = (window) => { const date = window.since.slice(0, "YYYY-MM-DD".length); return commentHeading({ date }); };
`;

const scratch = mkdtempSync(join(tmpdir(), "named-tree-guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Prints what the run serves as the project, to the file `HEY76_OUT` names. */
const READER = `const { existsSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { HOME_CHECKOUT } = await import(${JSON.stringify(join(REPO, "src/project-config.ts"))});
  const { homeHostConfig } = await import(${JSON.stringify(join(REPO, "src/host-config.ts"))});
  const { trackedTopLevelDirs } = await import(${JSON.stringify(join(REPO, "src/region-paths.ts"))});
  const host = homeHostConfig();
  writeFileSync(process.env.HEY76_OUT, JSON.stringify({
    checkouts: [HOME_CHECKOUT, host.projects.find((project) => project.id === host.primary).checkout],
    dirs: trackedTopLevelDirs(),
    uncommitted: existsSync(join(HOME_CHECKOUT, "uncommitted.txt")),
  }));`;

/** A test that writes the declaration of the project it is served, the way the HEY-74 incident did. */
const WRITER = `const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { resolveHomeProject } = await import(${JSON.stringify(join(REPO, "src/project-config.ts"))});
  const declaration = join(resolveHomeProject().settings, ".agent-org", "project.json");
  writeFileSync(declaration, "{}");
  writeFileSync(process.env.HEY76_OUT, JSON.stringify({ declaration }));`;

/** A leak past the clone: it writes the named checkout's own declaration, by a path handed to it. */
const LEAK = `const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.HEY76_NAMED_DECLARATION, "{\\"written\\":\\"by a test\\"}");`;

test("under rstest, a named checkout is served as a clone of its committed tree", { skip }, () => {
  const shell = shellNaming("rstest-reads");
  assertServedAClone(shell, underRstest(shell, READER));
});

test("under rstest, a test that writes the project it is served leaves the named checkout as it was", { skip }, () => {
  const shell = shellNaming("rstest-writes");
  const { declaration } = seenBy<{ declaration: string }>(shell, underRstest(shell, WRITER));
  assert.ok(isUnder(shell.temp, declaration), declaration);
});

test("under rstest, a run that changes the named checkout's declaration fails and names it", { skip }, () => {
  const shell = shellNaming("rstest-leaks");
  assertCaught(shell, underRstest(shell, LEAK));
});

test("under rstest, a name that is no checkout fails the run before any test", { skip }, () => {
  assertRefused("rstest-refused", underRstest);
});

test("under `node --test` with the preload, a named checkout is served as a clone of its committed tree", () => {
  const shell = shellNaming("node-reads");
  assertServedAClone(shell, underNodeTest(shell, READER));
});

test("under `node --test` with the preload, a run that changes the named checkout's declaration fails and names it", () => {
  const shell = shellNaming("node-leaks");
  assertCaught(shell, underNodeTest(shell, LEAK));
});

test("under `node --test` with the preload, a name that is no checkout fails the run before any test", () => {
  assertRefused("node-refused", underNodeTest);
});

test("with a checkout named, both files' meta tests and the pin run and pass", () => {
  const { status, output } = realFiles(shellNaming("real-named"));
  assert.equal(status, 0, output);
  for (const ran of [/✔ the script pin RAN:/, /✔ the a11ign readers RAN:/, /✔ the heading, the seven-day window/]) assert.match(output, ran);
  assert.equal(output.includes(`${PROJECT_TREE_ENV} is unset`), false, output);
});

test("with no checkout named, both files' meta tests skip and say the variable is unset", () => {
  const { status, output } = realFiles(shellNaming("real-unset", ""));
  assert.equal(status, 0, output);
  for (const name of ["the script pin RAN:", "the a11ign readers RAN:"]) {
    assert.match(output, new RegExp(`﹣ ${name}.*# ${PROJECT_TREE_ENV} is unset`), output);
  }
});

type Shell = ReturnType<typeof shellNaming>;
type Run = { status: number | null; output: string };

const isUnder = (dir: string, path: string) => path.startsWith(`${dir}${sep}`);

/** The run in `shell`, whose `result` this is, served a clone of the named checkout's commit under its own temp directory. */
function assertServedAClone(shell: Shell, result: Run): void {
  const { checkouts, dirs, uncommitted } = seenBy<{ checkouts: string[]; dirs: string[]; uncommitted: boolean }>(shell, result);
  for (const path of checkouts) assert.ok(isUnder(shell.temp, path), `${path} is not under the run's own temp directory ${shell.temp}`);
  assert.ok(dirs.includes("packages"), `the named checkout's tree is served: ${dirs.join(", ")}`);
  assert.equal(uncommitted, false, "only what is committed is served");
}

/** The run failed, by its `status`, and its `output` names the declaration of the `named` checkout. */
function assertCaught({ named }: Shell, { status, output }: Run): void {
  assert.notEqual(status, 0, output);
  assert.ok(output.includes(`${named.declaration} changed while the tests ran`), `the run names ${named.declaration}:\n${output}`);
}

/** A run `under` a runner, in the case `label`'s shell that names a folder that is no checkout, fails with the one line and runs no test. */
function assertRefused(label: string, under: (shell: Shell, body: string) => Run): void {
  const plain = mkdtempSync(join(scratch, "plain-"));
  const shell = shellNaming(label, plain);
  const { status, output } = under(shell, READER);
  assert.notEqual(status, 0, output);
  assert.ok(output.includes(`${PROJECT_TREE_ENV} names ${plain}, which is not a git checkout: unset it to run against the fixture project`), output);
  assert.equal(existsSync(shell.out), false, "no test ran");
}

/** What the canary in `shell` wrote, after a run (its `status` and `output`) that passed and left the named checkout as it was. */
function seenBy<Seen>(shell: Shell, { status, output }: Run): Seen {
  assert.equal(status, 0, output);
  assert.deepEqual(shell.named.read(), shell.named.planted, "the named checkout is as it was");
  return JSON.parse(readFileSync(shell.out, "utf8")) as Seen;
}

/** A shell for one case, in `label`'s own directory, that names a checkout made there, or `tree` when the case gives one. */
function shellNaming(label: string, tree?: string) {
  const dir = join(scratch, label);
  const temp = join(dir, "tmp");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(dir, "package.json"), "{\"type\":\"module\"}");
  const named = plantNamedCheckout(join(dir, "named"));
  const out = join(dir, "seen.json");
  const env: NodeJS.ProcessEnv = {
    ...process.env, TMPDIR: temp, A11Y_PRIVATE_TMP_BASE: join(dir, "base"), RSTEST_NO_AGENT: "1",
    [PROJECT_TREE_ENV]: tree ?? named.dir, HEY76_OUT: out, HEY76_NAMED_DECLARATION: named.declaration,
  };
  for (const name of ["A11Y_PRIVATE_TMP_RUN", "AGENT_ORG_TEST_HOST_LAID", "NODE_TEST_CONTEXT"]) delete env[name];
  return { dir, temp, named, out, env };
}

/** A checkout in `dir` of a project that has `packages/` and a CI-health script, with one file not committed. */
function plantNamedCheckout(dir: string) {
  cpSync(FIXTURE, dir, { recursive: true });
  for (const [path, text] of [["packages/x/README.md", "a package\n"], ["scripts/ci-health.ts", CI_HEALTH_SCRIPT]] as const) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "the named checkout");
  writeFileSync(join(dir, "uncommitted.txt"), "not yet");
  const declaration = join(dir, ".agent-org", "project.json");
  const read = () => [readFileSync(declaration, "utf8"), git(dir, "status", "--porcelain")];
  return { dir, declaration, read, planted: read() };
}

/** Run `git` with `args` in `cwd`, without the machine's signing or hooks, and return what it printed. */
function git(cwd: string, ...args: string[]): string {
  const own = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  return execFileSync("git", [...own.flatMap((setting) => ["-c", setting]), ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: "pipe" });
}

/** `body` as the one test of a run in `shell` under the real config's `globalSetup` and `setupFiles`. */
function underRstest(shell: Shell, body: string): Run {
  const real = (paths: string[] = []) => JSON.stringify(paths.map((path) => resolve(REPO, path)));
  const settings = `include: ["*.fixture.test.ts"], globals: true, globalSetup: ${real(config?.globalSetup)}, setupFiles: ${real(config?.setupFiles)}`;
  writeFileSync(join(shell.dir, "canary.fixture.test.ts"), `test("canary", async () => { ${body} });`);
  writeFileSync(join(shell.dir, "rstest.config.ts"), `export default { root: ${JSON.stringify(shell.dir)}, pool: { type: "forks" }, ${settings} };`);
  return run(shell, shell.dir, [rstestEntry(REPO), "run", "--config", join(shell.dir, "rstest.config.ts")]);
}

/** `body` as the one test of `node --import ./src/test-host-setup.ts --test <file>` in `shell`. */
function underNodeTest(shell: Shell, body: string): Run {
  const canary = join(shell.dir, "canary.test.ts");
  writeFileSync(canary, `import { test } from "node:test";\ntest("canary", async () => { ${body} });`);
  return run(shell, shell.dir, ["--import", PRELOAD, "--test", canary]);
}

/** The meta tests of the two real files that need a named checkout, and the pin, as `shell` runs them. */
function realFiles(shell: Shell): Run {
  const files = ["src/ci-health-liveness.test.ts", "src/packaging/work-gate-a11ign-readers.test.ts"];
  return run(shell, REPO, ["--import", PRELOAD, "--test", "--test-reporter=spec", "--test-name-pattern=RAN|still the script's", ...files]);
}

/** Run node with `args` in `cwd` and with the shell's `env`. */
function run({ env }: Shell, cwd: string, args: string[]): Run {
  const child = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8" });
  assert.equal(child.error, undefined, `the child run did not start: ${child.error?.message}`);
  return { status: child.status, output: `${child.stdout}${child.stderr}` };
}

/** The nearest `rstest` at or above `from`: CI may install it at a monorepo's root. */
function rstestEntry(from: string): string {
  const entry = join(from, "node_modules", "@rstest", "core", "bin", "rstest.js");
  if (existsSync(entry)) return entry;
  if (dirname(from) === from) throw new Error("no rstest above this repository");
  return rstestEntry(dirname(from));
}
