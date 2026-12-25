/**
 * library: the named checkout, its shells and the judgements of the three `named-project-tree*.e2e.test.ts` files (HEY-76)
 *
 * The checkout is built with git once for each file and copied for each shell.
 */
import { after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { type ChildRun } from "../lib/canary-run-fixture.ts";
import { fixtureGit } from "../lib/git-fixture.ts";
import { PROJECT_TREE_ENV } from "../test-host/test-host-project-tree.ts";

export const REPO = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE = join(REPO, "src", "packaging", "fixtures", "project-tree");
/** The shape of a11ign's script that the pin in `ci-health-liveness.test.ts` matches. */
const CI_HEALTH_SCRIPT = `const WINDOW_DAYS = 7;
export const commentHeading = ({ date }) => \`## CI health, week of \${date}\`;
export const READING_NAME = "ci-health";
const READING_SCHEMA = 1;
export const headingOf = (window) => { const date = window.since.slice(0, "YYYY-MM-DD".length); return commentHeading({ date }); };
`;

const scratch = mkdtempSync(join(tmpdir(), "named-tree-guard-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Prints what the run serves as the project, to the file `HEY76_OUT` names. */
export const READER = `const { existsSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { HOME_CHECKOUT } = await import(${JSON.stringify(join(REPO, "src/project/project-config.ts"))});
  const { homeHostConfig } = await import(${JSON.stringify(join(REPO, "src/host/host-config.ts"))});
  const { trackedTopLevelDirectories } = await import(${JSON.stringify(join(REPO, "src/specs/region-paths.ts"))});
  const host = homeHostConfig();
  writeFileSync(process.env.HEY76_OUT, JSON.stringify({
    checkouts: [HOME_CHECKOUT, host.projects.find((project) => project.id === host.primary).checkout],
    dirs: trackedTopLevelDirectories(),
    uncommitted: existsSync(join(HOME_CHECKOUT, "uncommitted.txt")),
  }));`;

/** A test that writes the declaration of the project it is served, the way the HEY-74 incident did. */
export const WRITER = `const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { resolveHomeProject } = await import(${JSON.stringify(join(REPO, "src/project/project-config.ts"))});
  const declaration = join(resolveHomeProject().settings, ".agent-org", "project.json");
  writeFileSync(declaration, "{}");
  writeFileSync(process.env.HEY76_OUT, JSON.stringify({ declaration }));`;

/** A leak past the clone: it writes the named checkout's own declaration, by a path handed to it. */
export const LEAK = `const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.HEY76_NAMED_DECLARATION, "{\\"written\\":\\"by a test\\"}");`;

export type Shell = ReturnType<typeof shellNaming>;

export const isUnder = (dir: string, path: string) => path.startsWith(`${dir}${sep}`);

/** The run in `shell`, whose `result` this is, served a clone of the named checkout's commit under its own temp directory. */
export function assertServedAClone(shell: Shell, result: ChildRun): void {
  const { checkouts, dirs, uncommitted } = seenBy<{ checkouts: string[]; dirs: string[]; uncommitted: boolean }>(shell, result);
  for (const path of checkouts) assert.ok(isUnder(shell.temp, path), `${path} is not under the run's own temp directory ${shell.temp}`);
  assert.ok(dirs.includes("packages"), `the named checkout's tree is served: ${dirs.join(", ")}`);
  assert.equal(uncommitted, false, "only what is committed is served");
}

/** The run failed, by its `status`, and its `output` names the declaration of the `named` checkout. */
export function assertCaught({ named }: Shell, { status, output }: ChildRun): void {
  assert.notEqual(status, 0, output);
  assert.ok(output.includes(`${named.declaration} changed while the tests ran`), `the run names ${named.declaration}:\n${output}`);
}

/** A run `under` a runner, in the case `label`'s shell that names a folder that is no checkout, fails with the one line and runs no test. */
export function assertRefused(label: string, under: (shell: Shell, body: string) => ChildRun): void {
  const plain = mkdtempSync(join(scratch, "plain-"));
  const shell = shellNaming(label, plain);
  const { status, output } = under(shell, READER);
  assert.notEqual(status, 0, output);
  assert.ok(output.includes(`${PROJECT_TREE_ENV} names ${plain}, which is not a git checkout: unset it to run against the fixture project`), output);
  assert.equal(existsSync(shell.out), false, "no test ran");
}

/** What the canary in `shell` wrote, after a run (its `status` and `output`) that passed and left the named checkout as it was. */
export function seenBy<Seen>(shell: Shell, { status, output }: ChildRun): Seen {
  assert.equal(status, 0, output);
  assert.deepEqual(shell.named.read(), shell.named.planted, "the named checkout is as it was");
  return JSON.parse(readFileSync(shell.out, "utf8")) as Seen;
}

/** A shell for one case, in `label`'s own directory, that names a checkout made there, or `tree` when the case gives one. */
export function shellNaming(label: string, tree?: string) {
  const dir = join(scratch, label);
  const temp = join(dir, "tmp");
  mkdirSync(temp, { recursive: true });
  writeFileSync(join(dir, "package.json"), "{\"type\":\"module\"}");
  const named = plantNamedCheckout(join(dir, "named"));
  const out = join(dir, "seen.json");
  const env = shellEnv(named, { TMPDIR: temp, A11Y_PRIVATE_TMP_BASE: join(dir, "base"), [PROJECT_TREE_ENV]: tree ?? named.dir, HEY76_OUT: out });
  return { dir, temp, named, out, env };
}

/** This process's environment with `own` over it and the `named` checkout's declaration, and without what would tell the child it is inside this run. */
function shellEnv(named: ReturnType<typeof plantNamedCheckout>, own: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, RSTEST_NO_AGENT: "1", ...own, HEY76_NAMED_DECLARATION: named.declaration };
  for (const name of ["A11Y_PRIVATE_TMP_RUN", "ATOMAUT_TEST_HOST_LAID", "NODE_TEST_CONTEXT"]) delete env[name];
  return env;
}

/** The checkout every case names a copy of, built by the first. */
let template: string | undefined;

/** A copy in `dir` of the planted checkout: its committed tree and its one file not committed. */
function plantNamedCheckout(dir: string) {
  template ??= buildCheckout(join(scratch, "template"));
  cpSync(template, dir, { recursive: true });
  const declaration = join(dir, ".agent-org", "project.json");
  const read = () => [readFileSync(declaration, "utf8"), fixtureGit(dir, "status", "--porcelain")];
  return { dir, declaration, read, planted: read() };
}

/** A checkout in `dir` of a project that has `packages/` and a CI-health script, with one file not committed. */
function buildCheckout(dir: string): string {
  cpSync(FIXTURE, dir, { recursive: true });
  for (const [path, text] of [["packages/x/README.md", "a package\n"], ["scripts/ci-health.ts", CI_HEALTH_SCRIPT]] as const) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  fixtureGit(dir, "init", "-q");
  fixtureGit(dir, "add", "-A");
  fixtureGit(dir, "commit", "-q", "-m", "the named checkout");
  writeFileSync(join(dir, "uncommitted.txt"), "not yet");
  return dir;
}
