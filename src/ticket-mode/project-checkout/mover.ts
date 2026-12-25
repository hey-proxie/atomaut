/**
 * The pass that keeps each project's checkout at origin's default branch (HEY-247).
 *
 * THE BOARD READS ITS DECLARATION (`.agent-org/project.json`) FROM THE PROJECT CHECKOUT, and the only thing that moved that checkout was the `beforeTick` command, as an `ExecStartPre=-` of the row-mode work-tick unit, whose
 * timer is disabled on the agents host (ADR 0019). The checkout went 26 h stale, still declared a repository main had dropped, and the doctor cloned it again. The clone-install sweep stood aside for it ("a mover moves it")
 * every ten minutes, and nothing moved it.
 *
 * SO THE BOARD RUNS THE COMMAND ITSELF, in the clone-install sweep's ten minutes, for each project of the host file that declares a `beforeTick`: fetch origin's default branch, and run the command in the checkout
 * when it has been behind for {@link GRACE_MS} or more, or when the last run failed. The grace is what keeps two movers apart: where the work-tick timer runs it moves the checkout every two minutes, so the board never finds it ten
 * minutes behind and never runs the command; the board asks systemd nothing. What it did is kept in the checkout's `.git` ({@link ./record.ts}), where the host alert reads it.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { messageOf } from "../../lib/attempt.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { hostFilePath } from "../settings/settings.ts";
import { log } from "../pool/pool-state.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { defaultGit, parseDefaultBranch } from "../worktree-ready/worktree.ts";
import { aheadOf, behindOf, isDetached } from "./behind.ts";
import type { CommandOutcome, CheckoutPass, DeclaredMover, FetchedCheckout, MoverDependencies } from "./mover.types.ts";
import { projectsOfHost } from "./projects.ts";
import type { ProjectCheckout } from "./projects.types.ts";
import { readRecord, writeRecord } from "./record.ts";
import type { CheckoutRecord, LastRun } from "./record.types.ts";

/** How long a checkout must have been behind before the board runs its command: two movers must not race, and the work-tick timer, where it runs, moves it every two minutes. */
export const GRACE_MS = 10 * 60_000;

/** A command that runs longer than this is ended: a network that stalls must not hold the sweep for good. */
const COMMAND_TIMEOUT_MS = 15 * 60_000;

/**
 * The pass over `dependencies`, for the clone-install sweep: each project that declares a `beforeTick` goes through {@link moveCheckout}, and one that throws is said and does not stop the next.
 * @param dependencies the seams (this machine's when absent)
 * @returns the pass, which settles when every project has been gone through
 */
export function projectCheckoutPass(dependencies: MoverDependencies = liveMover()): CheckoutPass {
  return async () => {
    const movers = dependencies.projects().filter(doesDeclareMover);
    for (const project of movers) {
      try {
        await moveCheckout(project, dependencies);
      } catch (error) {
        dependencies.say(`project-checkout: ${project.id}: ${messageOf(error).split("\n", 1)[0]}`);
      }
    }
  };
}

/** Whether `project` declares a `beforeTick`, which is what the pass moves it by. */
const doesDeclareMover = (project: ProjectCheckout): project is DeclaredMover => project.beforeTick !== null;

/**
 * The seams on this machine: real git, the commands run as the sandbox's git env allows, the clock, and the host file's projects.
 * @returns the seams
 */
export function liveMover(): MoverDependencies {
  return { git: defaultGit, run: runCommand, now: Date.now, projects: () => projectsOfHost(hostFilePath()), say: log, toolRoot: TOOL_ROOT, nodePath: process.execPath };
}

/**
 * Fetch origin for one project's checkout and run its declared command when it is due, recording what happened.
 * @param project the project and the `beforeTick` it declares
 * @param dependencies the seams
 */
async function moveCheckout(project: DeclaredMover, dependencies: MoverDependencies): Promise<void> {
  const { checkout } = project;
  const fetched = await fetchOrigin(checkout, dependencies);
  if (fetched === null) return;
  const behind = await behindOf(dependencies.git, checkout, fetched.ref);
  const isDue = behind !== null && dependencies.now() - behind.since >= GRACE_MS;
  if (!isDue && fetched.record.run?.ok !== false) return;
  await writeRecord(checkout, { ...fetched.record, run: await runDeclared(project, fetched.ref, dependencies) });
}

/**
 * Fetch origin's default branch into `checkout` and record the fetch, or record why it failed.
 * @param checkout the checkout's folder
 * @param dependencies the seams
 * @returns the ref fetched and the record with the fetch kept, or `null` when origin could not be fetched
 */
async function fetchOrigin(checkout: string, dependencies: MoverDependencies): Promise<FetchedCheckout | null> {
  const before = await readRecord(checkout);
  try {
    const ref = await fetchDefaultBranch(checkout, dependencies.git);
    return { ref, record: await writeRecord(checkout, { ...before, ref, fetchedAt: dependencies.now(), fetchError: null }) };
  } catch (error) {
    await keepRecordQuietly(checkout, { ...before, fetchError: messageOf(error).split("\n", 1)[0] });
    return null;
  }
}

/**
 * Write `record` as the record of `checkout`, and let it go when it cannot be written.
 * @param checkout the checkout's folder
 * @param record what to keep
 */
async function keepRecordQuietly(checkout: string, record: CheckoutRecord): Promise<void> {
  try {
    await writeRecord(checkout, record);
  } catch {
    return;
  }
}

/**
 * Fetch the branch origin's `HEAD` names.
 * @param checkout the checkout's folder
 * @param git git in a folder
 * @returns the ref, `origin/main`
 */
async function fetchDefaultBranch(checkout: string, git: Git): Promise<string> {
  const branch = parseDefaultBranch(await git(checkout, ["ls-remote", "--symref", "origin", "HEAD"]));
  await git(checkout, ["fetch", "--quiet", "origin", branch]);
  return `origin/${branch}`;
}

/**
 * Run the project's declared command in its checkout, or stand aside, and say which as a {@link LastRun}.
 * @param project the project and the `beforeTick` it declares
 * @param ref origin's default branch
 * @param dependencies the seams
 * @returns what was done
 */
async function runDeclared(project: DeclaredMover, ref: string, dependencies: MoverDependencies): Promise<LastRun> {
  const { checkout, beforeTick } = project;
  const aside = await standingAside(checkout, ref, dependencies);
  if (aside !== null) return { at: dependencies.now(), ok: false, command: beforeTick, line: aside };
  const done = await dependencies.run(checkout, argvOf(beforeTick, dependencies));
  return { at: dependencies.now(), ok: done.status === 0, command: beforeTick, line: done.status === 0 ? null : `exited ${done.status}: ${firstError(done.output)}` };
}

/**
 * Why the command is not run, or `null` when it is to be: a detached `HEAD` that holds commits origin lacks would leave them on no branch once the command detaches at origin. A dirty tree is not a reason: git refuses
 * a checkout that would overwrite edits, and that refusal becomes the recorded reason.
 * @param checkout the checkout's folder
 * @param ref origin's default branch
 * @param dependencies the seams
 * @returns the reason, or `null`
 */
async function standingAside(checkout: string, ref: string, dependencies: MoverDependencies): Promise<string | null> {
  if (!(await isDetached(dependencies.git, checkout))) return null;
  const ahead = await aheadOf(dependencies.git, checkout, ref);
  return ahead === 0 ? null : `stood aside: HEAD is detached and holds ${ahead} commit${ahead === 1 ? "" : "s"} that ${ref} does not, which moving it would leave on no branch`;
}

/**
 * The argument vector of `command`: a tool command (`atomaut ...`, or its old name `agent-org ...`) runs this release's own `src/bin.ts`, never a second version of the tool on PATH (#3464); any other command
 * runs as declared, split on whitespace, with no shell.
 * @param command the declared `beforeTick`
 * @param dependencies the node and the tool root of this release
 */
export function argvOf(command: string, dependencies: Pick<MoverDependencies, "toolRoot" | "nodePath">): readonly string[] {
  const [first, ...rest] = command.trim().split(/\s+/);
  return first === "atomaut" || first === "agent-org" ? [dependencies.nodePath, join(dependencies.toolRoot, "src", "bin.ts"), ...rest] : [first, ...rest];
}

/** The first line of `output` that reads as an error, else its last line. */
function firstError(output: string): string {
  const lines = output.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return lines.find((line) => /err|fail|refus/i.test(line)) ?? lines.at(-1) ?? "no output";
}

/**
 * `argv` run in `cwd` without a shell, as the sandbox's git env leaves the environment, and ended after {@link COMMAND_TIMEOUT_MS}.
 * @param cwd the checkout's folder
 * @param argv the program and its arguments
 */
function runCommand(cwd: string, argv: readonly string[]): Promise<CommandOutcome> {
  const [file, ...commandArguments] = argv;
  return new Promise((resolve) => {
    execFile(file, commandArguments, { cwd, encoding: "utf8", env: sandboxGitEnvironment(), timeout: COMMAND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ status: error === null ? 0 : (typeof error.code === "number" ? error.code : 1), output: `${stdout}\n${stderr}${error === null ? "" : `\n${error.message}`}` }));
  });
}
