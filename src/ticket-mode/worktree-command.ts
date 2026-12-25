#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:worktree -- a ticket-mode worker makes its worktree in the repository it chose: `ticket:worktree <repo> [--from <branch> [--step <n>]]`
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { RUN_HOST_FILE_ENV } from "./jobserver/ticket-state-directory.ts";
import { HOST_FILE_ENV, readTicketSettings, type TicketSettings } from "./settings/settings.ts";
import { stackBaseFile, writeStackBase } from "./stacked-pulls/stack-rebase.ts";
import { installDependencies } from "./worktree-ready/install.ts";
import { stepBranchOf } from "./board-view/plan-steps.ts";
import { addWorktree, defaultGit, reuseWorktree, worktreePath, type Git, type Prepared } from "./worktree-ready/worktree.ts";

/**
 * The variables the pool starts a worker with: its ticket, the ticket's branch, and the host file. The host file has its own name rather than
 * `ATOMAUT_HOST`, because the worker's shell reads the person's profile, which may set that one (measured 2026-10-13: a profile's
 * `export ATOMAUT_HOST=...` replaced the value the pool gave the pane).
 */
export const TICKET_ENV = Object.freeze({ key: "ATOMAUT_TICKET", branch: "ATOMAUT_TICKET_BRANCH", host: RUN_HOST_FILE_ENV });

/** The settings of the host file the variables `env` of a run name: the pool gives it as `ATOMAUT_TICKET_HOST`, else the host's own `ATOMAUT_HOST`. */
export const hostSettingsOf = (env: Readonly<Record<string, string | undefined>>): TicketSettings => readTicketSettings({ [HOST_FILE_ENV]: env[TICKET_ENV.host] ?? env[HOST_FILE_ENV] });

/** What {@link main} reaches the machine through: the host's settings, how a worktree's dependencies are installed, and git. */
export type Seams = Readonly<{ settings?: () => TicketSettings; install?: (worktree: string) => Promise<string | null>; git?: Git }>;

/** A branch name `--from` takes: no leading `-`, which git would read as an option, and no characters a branch name never has. */
const BRANCH = /^[\w.][\w./-]*$/;

/**
 * The worker chooses its repository, since a model can read where a ticket's work lands from what the ticket says, which a rule cannot. The ticket and its branch come from
 * the environment the pool starts the worker with, so the worker names only the repository. A worktree made from a stacked branch records the branch it was branched from, so it can be rebased onto that branch later.
 * @param argv the arguments after the command, the repository first
 * @param env the environment the worker runs in
 * @param seams the host's settings, the install of a made worktree's dependencies and git, each optional
 * @param seams.settings the host's settings
 * @param seams.install installs the dependencies of a made worktree
 * @param seams.git runs git in a checkout
 */
export async function main(argv: string[], env: Record<string, string | undefined>,
  { settings = () => hostSettingsOf(env), install = installDependencies, git = defaultGit }: Seams = {}): Promise<CommandResult> {
  const [repo, ...rest] = argv;
  const key = env[TICKET_ENV.key];
  const own = env[TICKET_ENV.branch];
  const options = optionsOf(rest);
  if (!repo || options === null) {
    return { code: 2, out: "usage: ticket:worktree <repo> [--from <branch> [--step <n>]]" };
  }
  if (!key || !own) return { code: 2, out: `ticket:worktree: ${TICKET_ENV.key} and ${TICKET_ENV.branch} are unset; it runs inside a ticket-mode worker` };
  return reportWorktree({ settings, install, git, repo, key, own, options });
}

/** The result of the command: the exit code and the line the worker reads. */
type CommandResult = { code: number; out: string };

/** What a worker's worktree run needs: the host's seams, the repository, the ticket's key and branch, and the options. */
type WorktreeRun = Required<Seams> & { repo: string; key: string; own: string; options: TicketOptions };

async function reportWorktree(run: WorktreeRun): Promise<CommandResult> {
  const branch = workBranchOf(run.own, run.options.step);
  try {
    return await makeInstallReport(run, branch);
  } catch (err) {
    return { code: 1, out: `ticket:worktree: ${String((err as Error)?.message ?? err).split("\n")[0]}` };
  }
}

async function makeInstallReport({ settings, install, git, repo, key, options }: WorktreeRun, branch: string): Promise<CommandResult> {
  const { from } = options;
  const current = settings();
  const made = await makeWorktree(repo, { settings: current, key, branch, git, ...(from ? { from } : {}) });
  if (from !== undefined && made.sha !== undefined) writeStackBase(stackBaseFile(current, key), { repo, branch: from, sha: made.sha });
  const installed = await install(made.path);
  return { code: 0, out: [reportOf(made, branch), ...(installed === null ? [] : [installed])].join("\n") };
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

/** The options of the command: the branch to make the worktree from, and the plan step that is stacked on it. */
type TicketOptions = Readonly<{ from?: string; step?: number }>;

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
  const named = flag === "--step" && more.length === 0 && /^\d+$/.test(number ?? "");
  return named && Number(number) >= 2 ? { from, step: Number(number) } : null;
}

/**
 * The branch a worker works on: the ticket's own, `own`, or, for plan step `step` stacked on the step before it, a branch of its own, so the lower step's branch stays put while its pull request is reviewed. PURE.
 */
const workBranchOf = (own: string, step: number | undefined): string => (step === undefined ? own : stepBranchOf(own, step));

/**
 * The worktree for `repo` in this ticket's folder: made on the ticket's branch, from `from` when it is given and the default branch otherwise,
 * or the one an earlier run of the ticket left. REFUSES a repository the host file does not list, naming the ones it does.
 * Making the worktree stays in code, so every worker gets the same branch rules: the ticket's own branch, never one checked out elsewhere, and the same worktree again on a retry.
 * @param repo the repository the worktree is for, as the host file names it
 * @param options the ticket's key, branch and host settings, with the branch it is made from and the git it is made with, when given
 * @param options.settings the host's settings, which name the repositories and the worktree root
 * @param options.key the ticket's key, which places the worktree
 * @param options.branch the branch the worktree works on
 * @param options.from the branch the worktree is made from, when given
 * @param options.git the git the worktree is made with; this machine's when a caller gives none
 */
export async function makeWorktree(repo: string, { settings, key, branch, from, git = defaultGit }: { settings: TicketSettings; key: string; branch: string; from?: string; git?: Git }): Promise<Prepared> {
  const clone = settings.clones[repo];
  if (clone === undefined) {
    throw new Error(`${repo} is not one of this machine's repositories (${Object.keys(settings.clones).join(", ")}). `
      + "If the fix belongs in another repository, write a wrong-repo outcome naming it as owner/repo: the board moves you to a repository it has, or may clone, and otherwise asks a person.");
  }
  const where = { repo, clone, path: worktreePath(settings.worktreeRoot, key, repo), branch };
  return existsSync(where.path) ? reuseWorktree({ ...where, ...(from ? { from } : {}) }, git) : addWorktree({ ...where, ...(from ? { from } : {}) }, git);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main(process.argv.slice(2), process.env).then(({ code, out }) => {
    (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
    process.exit(code);
  });
}
