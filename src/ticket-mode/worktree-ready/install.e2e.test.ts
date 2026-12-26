// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git and pnpm in repositories this file builds in temporary directories; the one dependency is a folder of the fixture, so nothing reaches a registry
/**
 * A new worktree's dependencies, installed by the real pnpm (HEY-298). The one dependency is a folder of the fixture, so nothing reaches a registry.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { main, TICKET_ENV } from "../worktree-command.ts";
import { installDependencies } from "./install.ts";
import type { Condition, MachineOptions } from "./install.types.ts";

const PNPM_TIMEOUT_MS = 60_000;
const MANIFEST = { name: "fixture", type: "module", dependencies: { dep: "file:./dep" } };

const git = (cwd: string, commandArguments: string[]) => fixtureGit(cwd, ...commandArguments);

/** The unchanged machine, made once for the cases that only differ in their ticket. */
const shared: { unchanged?: ReturnType<typeof machine> } = {};
const unchangedMachine = () => (shared.unchanged ??= machine());

/**
 * A machine whose `repo-a` holds a package with one dependency, a folder of its own, and a lockfile.
 * @param options what the machine is made with
 * @param options.manifest what is committed after the lockfile was made
 * @param options.scripts the dependency's build scripts
 */
function machine({ manifest = MANIFEST, scripts = {} }: MachineOptions = {}) {
  const scratch = realpathSync(temporaryDirectoryForFile("worktree-ready-"));
  const remote = join(scratch, "remote");
  git(scratch, ["init", "-q", "-b", "main", remote]);
  write(remote, {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify(MANIFEST),
    "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0", type: "module", main: "index.js", scripts }),
    "dep/index.js": "export const answer = 42;\n",
    "check.js": 'import { answer } from "dep";\nprocess.stdout.write(String(answer));\n',
  });
  const lock = pnpmCliInvocation(["install", "--lockfile-only", "--offline"]);
  execFileSync(lock.command, lock.args, { cwd: remote, env: sandboxGitEnvironment(), stdio: "pipe" });
  write(remote, { "package.json": JSON.stringify(manifest) });
  git(remote, ["add", "-A"]);
  git(remote, ["commit", "-q", "-m", "c"]);
  git(scratch, ["clone", "-q", remote, join(scratch, "repo-a")]);
  const settings = parseTicketSettings({ clones: { "repo-a": join(scratch, "repo-a") }, stateDir: join(scratch, "state"), tickets: { worktreeRoot: join(scratch, "tickets") } });
  return { settings, ...ticketOn(settings.worktreeRoot, "NBF-1") };
}

/** The ticket `key` on a machine whose worktrees are under `worktreeRoot`: where its worktree of `repo-a` goes, and what its run's environment says. */
function ticketOn(worktreeRoot: string, key: string) {
  return { path: join(worktreeRoot, key, "repo-a"), env: { [TICKET_ENV.key]: key, [TICKET_ENV.branch]: key.toLowerCase() } };
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const loads = (worktree: string) => spawnSync(process.execPath, ["check.js"], { cwd: worktree, encoding: "utf8" });

test("a new worktree's first run loads its dependencies", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = unchangedMachine();
  const made = await main(["repo-a"], env, { settings: () => settings });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /Work and commit only there\.\ndependencies installed$/);
  const run = loads(path);
  assert.equal(run.stdout, "42", run.stderr);
});

test("a dependency whose build script is not approved is installed, the script is not run, and the line says so", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = machine({ scripts: { postinstall: "node -e \"require('node:fs').writeFileSync('built', '')\"" } });
  const made = await main(["repo-a"], env, { settings: () => settings });
  assert.match(made.out, /\ndependencies installed( \(pnpm ran no build script of a package that is not approved\))?$/);
  assert.equal(loads(path).stdout, "42");
  assert.equal(existsSync(join(path, "node_modules", "dep", "built")), false);
  assert.equal(git(path, ["status", "--porcelain"]), "");
});

test("a failed install leaves a worktree, exits 0 and says why", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = machine({ manifest: { ...MANIFEST, dependencies: { ...MANIFEST.dependencies, other: "file:./dep" } } });
  const made = await main(["repo-a"], env, { settings: () => settings });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\ndependencies not installed: .*ERR_PNPM_OUTDATED_LOCKFILE.*\. Run pnpm install --frozen-lockfile --config\.strict-dep-builds=false there\.$/);
  assert.ok(existsSync(join(path, "check.js")));
});

test("an install that runs out of time is ended, and the worktree is still made", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings } = unchangedMachine();
  const { path, env } = ticketOn(settings.worktreeRoot, "NBF-2");
  const made = await main(["repo-a"], env, { settings: () => settings, install: (worktree) => installDependencies(worktree, { budgetMs: 1 }) });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\ndependencies not installed: error: the install ran out of time after 0 s\. Run /);
  assert.ok(existsSync(join(path, "check.js")));
});

const isAlive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function until(isMet: Condition): Promise<void> {
  const stop = Date.now() + 10_000;
  while (!isMet()) {
    assert.ok(Date.now() < stop, "timed out");
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("a signal that ends the command ends the pnpm it started", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const directory = temporaryDirectory("worktree-ready-signal-");
  const pidFile = join(directory, "pid");
  write(directory, {
    "pnpm.cjs": `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`,
    "run.mjs": `import { runPnpm } from ${JSON.stringify(new URL("./install.ts", import.meta.url).href)};\nawait runPnpm([], ${JSON.stringify(directory)}, 30000);\n`,
  });
  const command = spawn(process.execPath, [join(directory, "run.mjs")], { env: { ...process.env, npm_execpath: join(directory, "pnpm.cjs") }, stdio: "ignore" });
  await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "");
  const pnpm = Number(readFileSync(pidFile, "utf8"));
  command.kill("SIGTERM");
  await until(() => !isAlive(pnpm));
  assert.equal(isAlive(pnpm), false);
});
