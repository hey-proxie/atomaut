// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches a real `gh`, `herdr` or the network: every host, tool, project and bin directory is a temp directory this file builds and deletes, and the one program the launcher is made to start under a probe exits before it runs.
/**
 * #3532: `host:install` PUTS AN `atomaut` COMMAND IN `binDir`, AND IT RUNS THE TOOL'S CHECKOUT.
 *
 * Measured 2026-10-04T19:35Z at `v0.22.0`: `command -v agent-org` was empty in an agent session and `~/.local/bin` held `gh` and no `agent-org`. The
 * 40 `atomaut <cmd>` aliases in a project's `package.json` worked only because pnpm puts `node_modules/.bin` on the path of `pnpm run`, so removing
 * the dependency would leave every brief that says `atomaut <cmd>` with nothing to run.
 *
 *  1. `hostIdentityInstall` writes an executable `atomaut` into `binDir` whose bytes are the rendered shipped launcher. READ AGAINST the owned
 *     list, which on the unchanged tool has no such entry: that is the positive control, and the host with no `tool` is the other branch.
 *  2. The installed launcher, RUN as a child process from a scratch directory, executes THE `tool` THE HOST NAMES, with its arguments and its exit
 *     code. The control is a launcher rendered for a different checkout, which the same reader must tell apart.
 *  3. `host:check` (`hostUnitDrift`) reports it NOT INSTALLED when absent and DIVERGED when edited, by its path, and nothing when it is current.
 *  4. From a linked worktree the launcher and the project's own bin resolve the same project root, and this says WHICH rule each one answered by.
 *
 * The import of `../host-units-project.ts` comes first, since it makes a fixture project the tool's before `host-units.ts` resolves one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { toolNodeModules } from "../tool-copy/tool-node-modules.ts";
import type { UnitFinding } from "./host-install-atomaut-launcher.types.ts";
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";

const { hostIdentityDrift, ownedIdentityFiles } = await import("../../host-units/host-drift-findings-and-notes.ts");
const { hostIdentityInstall } = await import("../../host-units/gh-wrapper-and-notes.ts");
const { hostUnitDrift } = await import("../../host-units.ts");
const { shippedScriptText } = await import("../../host-units/shipped-unit-texts-and-declarations.ts");
const { homeHostConfig } = await import("../../host/host-config.ts");

const HOST_ENV = "ATOMAUT_HOST";
const NO_SYSTEMD_USER_LINES = "LANG=C\n";
const UNKNOWN_COMMAND_EXIT = 2;
const NODE_DIR = fileURLToPath(new URL(".", `file://${process.execPath}`));

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

/**
 * A `tool` that is only a `src/bin.ts`: it says which checkout it is and exits with 2 for `unknown-command`, as the real one does.
 * @param name the name the stub reports as its checkout, and the directory it is made in
 */
function stubTool(name: string): string {
  const tool = join(scratch(), name);
  mkdirSync(join(tool, "src"), { recursive: true });
  writeFileSync(join(tool, "src/bin.ts"),
    `const [name, ...rest] = process.argv.slice(2);\nprocess.stdout.write(JSON.stringify({ tool: ${JSON.stringify(name)}, name, rest }) + "\\n");\n`
    + `process.exit(name === "unknown-command" ? ${UNKNOWN_COMMAND_EXIT} : 0);\n`);
  return tool;
}
function scratch(): string {
  const root = join(tmpdir(), "atomaut-launcher-");
  const directory = realpathSync(mkdtempSync(root));
  scratchDirectories.push(directory);
  return directory;
}

function installInto(tool: string): { binDir: string, launcher: string, deps: ReturnType<typeof where> } {
  const binDirectory = join(scratch(), "bin");
  const dependencies = where(binDirectory, tool);
  hostIdentityInstall(dependencies as never);
  return { binDir: binDirectory, launcher: join(binDirectory, "atomaut"), deps: dependencies };
}

function where(binDirectory: string, tool?: string) {
  const root = scratch();
  return { host: hostWith(binDirectory, tool), env: {}, runsFrom: tool, scriptDir: binDirectory, workersDir: join(root, "workers"), leadsDir: join(root, "leads"), out: () => {} };
}

/**
 * The fixture host, with a scratch `binDir` and, when given, a `tool`: everything else the install reads is injected below.
 * The home is a scratch directory: the launcher runs `<home>/tool/current` when the machine has one, and a test must not find the machine's own.
 *
 * @param binDirectory the scratch directory the launcher is installed into
 */
function hostWith(binDirectory: string, tool?: string) {
  return { ...homeHostConfig(), home: scratch(), binDir: binDirectory, ...(tool === undefined ? {} : { tool }) };
}

/**
 * What the launcher printed and exited with, run from a directory that is no repository and with no `ATOMAUT_HOST`.
 * @param launcher the path of the installed launcher
 * @param commandArguments the command-line arguments to pass it
 */
function runFromElsewhere(launcher: string, commandArguments: string[]) {
  const environment = { ...sandboxGitEnvironment(), PATH: `${NODE_DIR}:/usr/bin:/bin` } as NodeJS.ProcessEnv;
  delete environment[HOST_ENV];
  const ran = spawnSync(launcher, commandArguments, { cwd: scratch(), env: environment, encoding: "utf8" });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

test("1. `host:install` writes an executable atomaut into binDir whose bytes are the rendered shipped launcher", () => {
  const tool = stubTool("tool-a");
  const { launcher, deps } = installInto(tool);
  const rendered = shippedScriptText("atomaut", deps as never);
  assert.ok(rendered !== null && rendered.includes(tool) && !rendered.includes("@@"), "the shipped launcher renders with the host's tool and no placeholder left");
  assert.equal(readFileSync(launcher, "utf8"), rendered);
  assert.ok((statSync(launcher).mode & 0o111) === 0o111, "executable by everyone who has it on PATH");
});

test("1. the positive control: the owned list HAS the launcher for a host with a tool and has NONE for a host without one", () => {
  const withTool = ownedIdentityFiles(where("/nonexistent-bin", "/nonexistent-tool") as never).map((f) => f.label);
  const without = ownedIdentityFiles(where("/nonexistent-bin") as never).map((f) => f.label);
  assert.ok(withTool.includes("atomaut launcher"), `the launcher is owned on a host that names a tool: ${withTool}`);
  assert.deepEqual(without.filter((label) => /atomaut/.test(label)), [], "a host with no tool has no checkout to launch, so it owns no launcher");
  assert.ok(without.includes("gh"), "and the list is the same list otherwise: the control reads the gh wrapper in both");
});

test("2. the launcher, RUN from a scratch directory, executes the tool the host names and passes arguments and the exit code through", () => {
  const tool = stubTool("tool-a");
  const { launcher } = installInto(tool);
  const ok = runFromElsewhere(launcher, ["row-claim", "check", "3532", "two words"]);
  assert.deepEqual([ok.status, JSON.parse(ok.stdout)], [0, { tool: "tool-a", name: "row-claim", rest: ["check", "3532", "two words"] }], ok.stderr);
  const refused = runFromElsewhere(launcher, ["unknown-command"]);
  assert.equal(refused.status, UNKNOWN_COMMAND_EXIT, "an exit of 2 for an unknown command stays 2");
});

test("2. the control: a launcher that execs a DIFFERENT checkout's bin.ts is told apart by the same reading", () => {
  const { launcher: ofB } = installInto(stubTool("tool-b"));
  const ran = JSON.parse(runFromElsewhere(ofB, ["row-claim"]).stdout).tool;
  assert.equal(ran, "tool-b");
  assert.notEqual(ran, "tool-a", "the launcher of B does not satisfy the question 'does it run A'");
});

/**
 * `host:check`'s own drift, with systemd stubbed and the fixture project's shipped directory, narrowed to the launcher's path.
 * @param dependencies the install's environment, as `where` gives it
 * @param launcher the path of the launcher whose findings are kept
 */
function launcherFindings(dependencies: ReturnType<typeof where>, launcher: string) {
  const asked = { ...dependencies, systemctl: () => NO_SYSTEMD_USER_LINES, shippedDir: join(TOOL_ROOT, "host") };
  return (hostUnitDrift(asked as never) as UnitFinding[]).filter((d) => d.unit === launcher);
}

test("3. an absent launcher is NOT INSTALLED, an edited one DIVERGED, an installed one neither, each by its path", () => {
  const { binDir, launcher, deps } = installInto(stubTool("tool-a"));
  assert.deepEqual(launcherFindings(deps, launcher), [], "the installed one is current");
  writeFileSync(launcher, `${readFileSync(launcher, "utf8")}# edited by hand\n`);
  assert.deepEqual(launcherFindings(deps, launcher).map((d) => d.problem), ["DIVERGED"]);
  rmSync(launcher);
  assert.deepEqual(launcherFindings(deps, launcher).map((d) => d.problem), ["NOT INSTALLED"]);
  assert.ok(!existsSync(join(binDir, "atomaut")));
  assert.deepEqual(hostIdentityDrift(deps as never).filter((d: UnitFinding) => d.unit === launcher).length, 1, "and the identity drift alone names it too");
});

/**
 * A preload for every node process of the command: it records which project the tool resolved (or that it refused) and ends the process BEFORE the
 * program runs, so the command asked about is never executed. `bin.ts` itself is skipped because the program it starts is the one that resolves.
 */
const PROBE = String.raw`import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const program = process.argv[1] ?? "";
if (!program.endsWith("bin.ts")) {
  const config = pathToFileURL(program.slice(0, program.lastIndexOf("/src/") + "/src/".length) + "project/project-config.ts").href;
  let line;
  try { line = "ROOT " + (await import(config)).HOME_CHECKOUT; } catch (cause) { line = "REFUSED " + cause.name; }
  appendFileSync(process.env.PROBE_OUT, line + "\n");
  process.exit(0);
}
`;

/**
 * What the command resolved when run from the linked worktree, one line per node process that got as far as asking.
 * `ATOMAUT_HOST`, when set through env, is the explicit override: it names the primary project's main checkout and never a linked worktree.
 * @param project the project from `projectWithLinkedWorktree`
 * @param argv the command and its arguments
 * @param environment the variables added to a clean environment
 */
function resolvedRoot(project: ReturnType<typeof projectWithLinkedWorktree>, argv: string[], environment: Record<string, string> = {}): string {
  const out = join(scratch(), "probe.out");
  const clean = { ...sandboxGitEnvironment(), PATH: `${NODE_DIR}:/usr/bin:/bin`, NODE_OPTIONS: `--import ${project.probe}`, PROBE_OUT: out } as NodeJS.ProcessEnv;
  delete clean[HOST_ENV];
  Object.assign(clean, environment);
  const [command, ...commandArguments] = argv;
  spawnSync(command, commandArguments, { cwd: project.linked, env: clean, encoding: "utf8" });
  return existsSync(out) ? readFileSync(out, "utf8").trim() : "(the command never asked)";
}

/**
 * A project (its main checkout and a LINKED worktree of it) with the tool installed in its own `node_modules`, as a project's `pnpm run` finds it.
 * The launcher's standalone copy sits where no declared project is within three levels up, since a monorepo's `src` there would answer first.
 * The project's own copy sits outside node_modules, since Node 24 refuses to strip the types of a `.ts` file under one.
 */
function projectWithLinkedWorktree() {
  const root = scratch();
  const main = join(root, "project");
  mkdirSync(join(main, ".agent-org"), { recursive: true });
  cpSync(join(PROJECT_ROOT, ".agent-org/project.json"), join(main, ".agent-org/project.json"));
  const standalone = join(root, "agent-org");
  cpSync(join(TOOL_ROOT, "src"), join(standalone, "src"), { recursive: true });
  cpSync(join(TOOL_ROOT, "package.json"), join(standalone, "package.json"));
  const hostFile = join(root, "host.json");
  const projectHost = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
  writeFileSync(hostFile, JSON.stringify({ ...projectHost,
    binDir: join(root, "bin"), primary: "p", projects: [{ id: "p", checkout: main }], tool: standalone }));
  git(main, "init", "-q", "-b", "main");
  git(main, "add", "-A");
  git(main, "commit", "-q", "-m", "project");
  const linked = join(root, "project-wt");
  git(main, "worktree", "add", "-q", "-b", "agent/x", linked);
  const probe = join(root, "probe.mjs");
  writeFileSync(probe, PROBE);
  const installed = join(root, "own-copy/agent-org");
  cpSync(join(TOOL_ROOT, "src"), join(installed, "src"), { recursive: true });
  cpSync(join(TOOL_ROOT, "package.json"), join(installed, "package.json"));
  symlinkSync(toolNodeModules(), join(installed, "node_modules"));
  symlinkSync(toolNodeModules(), join(standalone, "node_modules"));
  return { root, main, linked, standalone, hostFile, probe, ownBin: join(installed, "src/bin.ts") };
}

function git(cwd: string, ...commandArguments: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.test", "-c", "user.name=t", ...commandArguments], { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
}

test("4. from a linked worktree the launcher and the project's own bin resolve the same project root, by the working directory's repository", () => {
  const project = projectWithLinkedWorktree();
  hostIdentityInstall(where(join(project.root, "bin"), project.standalone) as never);
  const launcher = join(project.root, "bin/atomaut");
  const command = "worktrees:prune";
  const own = resolvedRoot(project, [process.execPath, project.ownBin, command]);
  const unset = resolvedRoot(project, [launcher, command]);
  const declared = resolvedRoot(project, [launcher, command], { [HOST_ENV]: project.hostFile });
  assert.equal(own, `ROOT ${project.linked}`, "the rule `pnpm run` answered by: the working directory's repository");
  assert.equal(unset, own, "the launcher with no ATOMAUT_HOST: the same rule, so the same root");
  assert.equal(declared, `ROOT ${project.main}`, "POSITIVE CONTROL: the other rule, ATOMAUT_HOST's primary, is a different root, so the equality above is not vacuous");
  assert.notEqual(declared, unset, "the two rules are told apart by this reading");
});
