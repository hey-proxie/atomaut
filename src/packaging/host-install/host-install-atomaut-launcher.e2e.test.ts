// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches a real `gh`, `herdr` or the network: every host, tool, project and bin directory is a temp directory, and the one program the launcher is made to start under a probe exits before it runs.
/**
 * Points 2 and 4 of `host-install-atomaut-launcher.test.ts`: the installed launcher, run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";
import { hostIdentityInstall } from "../../host-units/gh-wrapper-and-notes.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { toolNodeModules } from "../tool-copy/tool-node-modules.ts";
import { installInto, scratch, stubTool, UNKNOWN_COMMAND_EXIT, where } from "./host-install-atomaut-launcher.test.support.ts";

const HOST_ENV = "ATOMAUT_HOST";
const NODE_DIR = fileURLToPath(new URL(".", `file://${process.execPath}`));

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
