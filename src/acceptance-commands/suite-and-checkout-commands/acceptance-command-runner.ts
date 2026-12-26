/**
 * Runs one Acceptance command in the worktree it was started in, and reads which git tree a command runs in.
 */
import { execFileSync, execSync } from "node:child_process";
import { basename, dirname } from "node:path";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { CommandWhere, ExecFailure, LeadingCdRequest, LeadingCdRewrite, QuotedCdTarget, RunOptions, RunnerActs, RunnerTree } from "./acceptance-command-runner.types.ts";

/**
 * The `cd` that opens a command: the start of the line, or the start of the `bash -c '...'` string that is the command.
 * A `cd` after `&&` or `;` is not leading and is left where it is.
 */
const RUN_LEADING_CD = /^(\s*(?:(?:ba|z)?sh\s+-\w*c\s+['"]\s*)?cd\s+)("[^"]*"|'[^']*'|[^\s&;|'")]+)/;

const liveActs: RunnerActs = { dirsOf: gitDirectoriesOf, exitStatus: commandExitStatus };

/**
 * Runs one Acceptance command FOR REAL, in the top level of the worktree the process was started in, and prints the rewrite line first when a
 * leading `cd` into the primary checkout was pointed at that worktree. The ONE runner: `pr-open.ts`'s check and CI's `main` both call it.
 * A leading `cd` into the primary checkout is pointed at the worktree because the primary checkout carries the change only after the merge,
 * so the Acceptance would test the wrong tree.
 *
 * @param command the Acceptance command to run
 * @param [options] the run's seams: the child's environment, where the process was started, and what starts the programs
 * @param options.env the child's environment (the process's, when absent)
 * @param options.cwd where the process was started, and is the
 *   directory the command runs in when it is no working tree at all
 * @param options.acts what starts git and bash
 * @returns the command's exit code
 */
export function runAcceptanceCommand(command: string, { env, cwd = process.cwd(), acts = liveActs }: RunOptions = {}): number {
  const tree = acceptanceTree(cwd, acts.dirsOf);
  let toRun = command;
  if (tree?.primary) {
    const rewrite = rewriteLeadingCd(command, tree.primary, tree.worktree);
    if (rewrite) {
      toRun = rewrite.command;
      console.log(rewrite.line);
    }
  }
  return acts.exitStatus(toRun, { cwd: tree?.worktree ?? cwd, env });
}

function commandExitStatus(command: string, { cwd, env }: CommandWhere): number {
  try {
    execSync(command, { stdio: "inherit", shell: "/bin/bash", cwd, ...(env ? { env } : {}) });
    return 0;
  } catch (error) {
    const status = (error as ExecFailure).status;
    return typeof status === "number" ? status : 1;
  }
}

/**
 * `command` with a LEADING `cd` into `primary` (or a directory in it) pointed at `worktree` instead, or null when it has none. The target is
 * rewritten to `.` or `./sub` -- relative, because the command runs with `cwd` at the worktree's top level and so the path needs no quoting
 * the original did not -- and `line` says so, for the run to print first. A `cd` into another repository's checkout is not this check's.
 */
export function rewriteLeadingCd(command: string, primary: string, worktree: string): LeadingCdRewrite | null {
  const match = RUN_LEADING_CD.exec(command);
  if (match === null) return null;
  const { quote, target } = quotedCdTarget(match[2]);
  const rest = insidePrimary(target, primary);
  if (rest === null || primary === worktree) return null;
  return rewrittenLeadingCd({ command, match, quote, target, relative: `.${rest}`, primary, worktree });
}

function quotedCdTarget(token: string): QuotedCdTarget {
  const quote = /^["']/.test(token) ? token[0] : "";
  return { quote, target: quote ? token.slice(1, -1) : token };
}

function rewrittenLeadingCd({ command, match, quote, target, relative, primary, worktree }: LeadingCdRequest): LeadingCdRewrite {
  return {
    command: `${match[1]}${quote}${relative}${quote}${command.slice(match[0].length)}`,
    line: `RUN-IN-WORKTREE: a leading \`cd ${target}\` is into the primary checkout (${primary}); run in this worktree (${worktree}) as \`cd ${relative}\``,
  };
}

/** What follows `primary` in `target` (`""`, or `"/sub/dir"`), or null when `target` is not in that checkout. */
export function insidePrimary(target: string, primary: string): string | null {
  const root = primary.replace(/\/+$/, "");
  const path = target.replace(/\/+$/, "");
  return path === root || path.startsWith(`${root}/`) ? path.slice(root.length) : null;
}

/**
 * The top level of the git working tree `cwd` is in, and the PRIMARY checkout of the repository that tree belongs to (the parent of its
 * common `.git`, which is the primary checkout for a linked worktree too). `null` is "cannot tell" -- `cwd` is no working tree -- and the
 * callers then run as they always did; `primary` is `null` for a bare or separate-git-dir repository, which has no such checkout to name.
 *
 * `cwd` is where it is asked from, and `directoriesOf` is what answers for git there.
 * @param cwd where the tree is asked from
 * @param directoriesOf the git lines for `cwd`: the working tree's top level, then the common git directory
 */
export function acceptanceTree(cwd: string = process.cwd(), directoriesOf: RunnerActs["dirsOf"] = gitDirectoriesOf): RunnerTree | null {
  try {
    return treeOf(directoriesOf(cwd));
  } catch {
    return null;
  }
}

function treeOf([worktree, common]: readonly string[]): RunnerTree | null {
  if (!worktree) return null;
  return { worktree, primary: basename(common ?? "") === ".git" ? dirname(common) : null };
}

function gitDirectoriesOf(cwd: string): string[] {
  return execFileSync("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
    { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "ignore"] }).split("\n");
}
