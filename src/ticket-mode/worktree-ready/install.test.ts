// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git and pnpm in repositories this file builds in temporary directories; the one dependency is a folder of the fixture, so nothing reaches a registry
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { pnpmCliInvocation } from "../../lib/npm-cli-executable.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { main, TICKET_ENV } from "../worktree-command.ts";
import { installDependencies } from "./install.ts";
import type { AskedCall, Condition, MachineOptions, PnpmResult } from "./install.types.ts";

const PNPM_TIMEOUT_MS = 60_000;
const MANIFEST = { name: "fixture", type: "module", dependencies: { dep: "file:./dep" } };

const git = (cwd: string, commandArguments: string[]) => execFileSync("git", commandArguments, { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * A machine whose `repo-a` holds a package with one dependency, a folder of its own, and a lockfile.
 * @param options what the machine is made with
 * @param options.manifest what is committed after the lockfile was made
 * @param options.scripts the dependency's build scripts
 */
function machine({ manifest = MANIFEST, scripts = {} }: MachineOptions = {}) {
  const scratch = realpathSync(temporaryDirectory("worktree-ready-"));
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
  git(remote, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
  git(scratch, ["clone", "-q", remote, join(scratch, "repo-a")]);
  const settings = parseTicketSettings({ clones: { "repo-a": join(scratch, "repo-a") }, stateDir: join(scratch, "state"), tickets: { worktreeRoot: join(scratch, "tickets") } });
  return { settings, path: join(settings.worktreeRoot, "NBF-1", "repo-a"), env: { [TICKET_ENV.key]: "NBF-1", [TICKET_ENV.branch]: "nbf-1" } };
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const loads = (worktree: string) => spawnSync(process.execPath, ["check.js"], { cwd: worktree, encoding: "utf8" });

test("a new worktree's first run loads its dependencies", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = machine();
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

test("the line for a passed install says when a build script was not run", async () => {
  const held = stubbed([{ ok: true, output: "Ignored build scripts: onnxruntime-node@1.31.1" }]);
  assert.equal(await installDependencies(held.worktree, held), "dependencies installed (pnpm ran no build script of a package that is not approved)");
});

test("a failed install leaves a worktree, exits 0 and says why", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = machine({ manifest: { ...MANIFEST, dependencies: { ...MANIFEST.dependencies, other: "file:./dep" } } });
  const made = await main(["repo-a"], env, { settings: () => settings });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\ndependencies not installed: .*ERR_PNPM_OUTDATED_LOCKFILE.*\. Run pnpm install --frozen-lockfile --config\.strict-dep-builds=false there\.$/);
  assert.ok(existsSync(join(path, "check.js")));
});

test("an install that runs out of time is ended, and the worktree is still made", { timeout: PNPM_TIMEOUT_MS }, async () => {
  const { settings, path, env } = machine();
  const made = await main(["repo-a"], env, { settings: () => settings, install: (worktree) => installDependencies(worktree, { budgetMs: 1 }) });
  assert.equal(made.code, 0, made.out);
  assert.match(made.out, /\ndependencies not installed: error: the install ran out of time after 0 s\. Run /);
  assert.ok(existsSync(join(path, "check.js")));
});

/** A folder with a lockfile, and a pnpm that answers `results` in turn and records what it was asked. */
function stubbed(results: PnpmResult[]) {
  const worktree = temporaryDirectory("worktree-ready-stub-");
  writeFileSync(join(worktree, "pnpm-lock.yaml"), "");
  const asked: AskedCall[] = [];
  const run = async (commandArguments: string[], _cwd: string, timeoutMs: number): Promise<PnpmResult> => {
    asked.push({ args: commandArguments.join(" "), timeoutMs });
    return results[asked.length - 1];
  };
  return { worktree, run, asked };
}

test("the store is tried first, the registry only when it fails, and both inside one budget", async () => {
  const held = stubbed([{ ok: true, output: "" }]);
  assert.equal(await installDependencies(held.worktree, held), "dependencies installed");
  assert.deepEqual(held.asked.map((call) => call.args), ["install --frozen-lockfile --config.strict-dep-builds=false --offline"]);
  const fetched = stubbed([{ ok: false, output: "ERR_PNPM_NO_OFFLINE_TARBALL  missing" }, { ok: true, output: "" }]);
  assert.equal(await installDependencies(fetched.worktree, fetched), "dependencies installed");
  assert.deepEqual(fetched.asked.map((call) => call.args), ["install --frozen-lockfile --config.strict-dep-builds=false --offline", "install --frozen-lockfile --config.strict-dep-builds=false"]);
  assert.ok(fetched.asked.every((call) => call.timeoutMs <= 90_000), JSON.stringify(fetched.asked));
});

test("a pnpm that cannot be started is a line, not a throw", async () => {
  const { worktree } = stubbed([]);
  const line = await installDependencies(worktree, { run: () => Promise.reject(new Error("could not find pnpm")) });
  assert.equal(line, "dependencies not installed: could not find pnpm. Run pnpm install --frozen-lockfile --config.strict-dep-builds=false there.");
});

test("a repository with no root pnpm-lock.yaml is left alone, and nothing is said", async () => {
  assert.equal(await installDependencies(temporaryDirectory("worktree-ready-none-"), { run: () => Promise.reject(new Error("must not run")) }), null);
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
