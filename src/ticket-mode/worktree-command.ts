// @ts-check
import { existsSync } from "node:fs";

import { stepBranchOf } from "./board-view/steps/plan-steps.ts";
import { HOST_FILE_ENV,RUN_HOST_FILE_ENV } from "./jobserver/ticket-state-directory.ts";
import { readTicketSettings } from "./settings/host-file-reading.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { readStackBase, stackBaseFile, writeStackBase } from "./stacked-pulls/stack-rebase/stack-base-file.ts";
import type { CommandResult, MakeWorktreeOptions, Seams, StackRecordInputs, TicketOptions, WorktreeRun } from "./worktree-command.types.ts";
import { installDependencies } from "./worktree-ready/install.ts";
import { addWorktree, defaultGit, reuseWorktree, worktreePath } from "./worktree-ready/worktree.ts";
import type { Prepared } from "./worktree-ready/worktree.types.ts";

/**
 * The variables the pool starts a worker with: its ticket, the ticket's branch, and the host file. The host file has its own name rather than
 * `ATOMAUT_HOST`, because the worker's shell reads the person's profile, which may set that one (measured 2026-10-13: a profile's
 * `export ATOMAUT_HOST=...` replaced the value the pool gave the pane).
 */
export const TICKET_ENV = Object.freeze({ key: "ATOMAUT_TICKET", branch: "ATOMAUT_TICKET_BRANCH", host: RUN_HOST_FILE_ENV });

/**
 * The settings of the host file the variables of a run name: the pool gives it as `ATOMAUT_TICKET_HOST`, else the host's own `ATOMAUT_HOST`.
 * @param environment the variables the run is started with
 */
export const hostSettingsOf = (environment: Readonly<Record<string, string | undefined>>): TicketSettings => readTicketSettings({ [HOST_FILE_ENV]: environment[TICKET_ENV.host] ?? environment[HOST_FILE_ENV] });

/** A branch name `--from` takes: no leading `-`, which git would read as an option, and no characters a branch name never has. */
const BRANCH = /^[\w.][\w./-]*$/;

/** Runs the command with this process's arguments and environment, writes the line it gives, and exits with its code. */
export async function runFromCommandLine(): Promise<void> {
  const { code, out } = await main(process.argv.slice(2), process.env);
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  process.exit(code);
}

/**
 * The worker chooses its repository, since a model can read where a ticket's work lands from what the ticket says, which a rule cannot. The ticket and its branch come from
 * the environment the pool starts the worker with, so the worker names only the repository. A worktree made from a stacked branch records the branch it was branched from, so it can be rebased onto that branch later.
 * @param argv the arguments after the command, the repository first
 * @param environment the environment the worker runs in
 * @param seams the host's settings, the install of a made worktree's dependencies and git, each optional
 * @param seams.settings the host's settings
 * @param seams.install installs the dependencies of a made worktree
 * @param seams.git runs git in a checkout
 */
export async function main(argv: string[], environment: Record<string, string | undefined>,
  { settings = () => hostSettingsOf(environment), install = installDependencies, git = defaultGit }: Seams = {}): Promise<CommandResult> {
  const [repository, ...rest] = argv;
  const key = environment[TICKET_ENV.key];
  const own = environment[TICKET_ENV.branch];
  const options = optionsOf(rest);
  if (!repository || options === null) {
    return { code: 2, out: "usage: ticket:worktree <repo> [--from <branch> [--step <n>]]" };
  }
  if (!key || !own) return { code: 2, out: `ticket:worktree: ${TICKET_ENV.key} and ${TICKET_ENV.branch} are unset; it runs inside a ticket-mode worker` };
  return reportWorktree({ settings, install, git, repository, key, own, options });
}

async function reportWorktree(run: WorktreeRun): Promise<CommandResult> {
  const branch = workBranchOf(run.own, run.options.step);
  try {
    return await makeInstallReport(run, branch);
  } catch (error) {
    return { code: 1, out: `ticket:worktree: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}` };
  }
}

async function makeInstallReport({ settings, install, git, repository, key, options }: WorktreeRun, branch: string): Promise<CommandResult> {
  const { from } = options;
  const current = settings();
  const made = await makeWorktree(repository, { settings: current, key, branch, git, ...(from && { from }) });
  if (from !== undefined) await writeWorktreeBase({ path: stackBaseFile(current, key), repository, from, made, git });
  const installed = await install(made.path);
  return { code: 0, out: [reportOf(made, branch), ...(installed === null ? [] : [installed])].join("\n") };
}

/**
 * Record at `path` that the worktree `made` of `repository` is built on `from` (HEY-567). A new branch records the commit it was made at. A reused or reattached one is where the worker merges `from` in, so
 * it records the commit `from` is pushed at, read through `git`, unless it already has this record: that one says what the tree already holds, which the board merges a moved base against.
 */
async function writeWorktreeBase({ path, repository, from, made, git }: StackRecordInputs): Promise<void> {
  if (made.sha !== undefined) return writeStackBase(path, { repo: repository, branch: from, sha: made.sha });
  const recorded = await readStackBase(path);
  if (recorded?.repo === repository && recorded.branch === from) return;
  await git(made.path, ["fetch", "--quiet", "origin", from]);
  const sha = await git(made.path, ["rev-parse", `origin/${from}`]);
  writeStackBase(path, { repo: repository, branch: from, sha: sha.trim() });
}

/**
 * The line that tells the worker where the worktree `made` for `branch` is and what it holds: the commits of a reattached branch are unread by this
 * worker. PURE.
 */
function reportOf(made: Prepared, branch: string): string {
  const where = `worktree for ${made.repo}: ${made.path}`;
  if (made.reattached === undefined) return `${where} (branch ${branch}, from ${made.base}). Work and commit only there.`;
  const lacks = made.behind === undefined ? "" : `, and lacks ${commitsText(made.behind)} of origin/${made.base}`;
  const holds = `it holds ${commitsText(made.reattached)} not on origin/${made.base}, left by earlier work on this ticket${lacks}`;
  const kept = made.pinned === undefined ? "" : ` The detached HEAD of the deleted folder is kept at ${made.pinned}.`;
  return `${where} (branch ${branch}, reattached: ${holds}). Read them before you build on them.${kept} Work and commit only there.`;
}

/** `count` commits in words. PURE. */
const commitsText = (count: number): string => `${count} commit${count === 1 ? "" : "s"}`;

/** Whether `name` is a branch name `--from` takes, which is not a flag. */
const isBranch = (name: string | undefined): name is string => name !== undefined && BRANCH.test(name);

/**
 * The options `rest` holds, the arguments after the repository: none, `--from <branch>`, or `--from <branch> --step <n>` with `n` the number of a plan step after the first. Null when `rest` holds anything else. PURE.
 */
function optionsOf(rest: readonly string[]): TicketOptions | null {
  const [flag, from, ...step] = rest;
  if (rest.length === 0) return {};
  if (flag !== "--from" || !isBranch(from)) return null;
  return step.length === 0 ? { from } : stepOptionOf(from, step);
}

/** The options of `--from <branch>` (`from`) with the words that follow it, `step`: `--step <n>` and nothing else, or null. PURE. */
function stepOptionOf(from: string, step: readonly string[]): TicketOptions | null {
  const [flag, number, ...more] = step;
  const isNamed = flag === "--step" && more.length === 0 && /^\d+$/.test(number ?? "");
  return isNamed && Number(number) >= 2 ? { from, step: Number(number) } : null;
}

/**
 * The branch a worker works on: the ticket's own, `own`, or, for plan step `step` stacked on the step before it, a branch of its own, so the lower step's branch stays put while its pull request is reviewed. PURE.
 */
const workBranchOf = (own: string, step: number | undefined): string => (step === undefined ? own : stepBranchOf(own, step));

/**
 * The worktree for `repo` in this ticket's folder: made on the ticket's branch, from `from` when it is given and the default branch otherwise,
 * or the one an earlier run of the ticket left. REFUSES a repository the host file does not list, naming the ones it does.
 * Making the worktree stays in code, so every worker gets the same branch rules: the ticket's own branch, never one checked out elsewhere, and the same worktree again on a retry.
 * @param repository the repository the worktree is for, as the host file names it
 * @param options the ticket's key, branch and host settings, with the branch it is made from and the git it is made with, when given
 * @param options.settings the host's settings, which name the repositories and the worktree root
 * @param options.key the ticket's key, which places the worktree
 * @param options.branch the branch the worktree works on
 * @param options.from the branch the worktree is made from, when given
 * @param options.git the git the worktree is made with; this machine's when a caller gives none
 */
export async function makeWorktree(repository: string, { settings, key, branch, from, git = defaultGit }: MakeWorktreeOptions): Promise<Prepared> {
  const clone = settings.clones[repository];
  if (clone === undefined) {
    throw new Error(`${repository} is not one of this machine's repositories (${Object.keys(settings.clones).join(", ")}). `
      + "If the fix belongs in another repository, write a wrong-repo outcome naming it as owner/repo: the board moves you to a repository it has, or may clone, and otherwise asks a person.");
  }
  const where = { repo: repository, clone, path: worktreePath(settings.worktreeRoot, key, repository), branch };
  return existsSync(where.path) ? reuseWorktree({ ...where, ...(from && { from }) }, git) : addWorktree({ ...where, ...(from && { from }) }, git);
}
