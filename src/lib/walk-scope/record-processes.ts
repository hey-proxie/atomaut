/** What a started process reads of the checkout: a git command line is read for its paths, and any other process is the whole repository. */
import { basename, delimiter } from "node:path";

import type { CommandOptions, EnvironmentOption, GitRunParts, SpawnOptions, WalkScopeState } from "../walk-scope.types.ts";
import { gitInvocation, gitPathspecs } from "./git-command-line.ts";
import { unbounded } from "./observer-state.ts";
import { baseOf, pointsHere, repositoryPath } from "./project-tree.ts";
import { recordGlob, recordListing } from "./record-paths.ts";

const POPULATION_FREE_GIT = new Set(["rev-parse", "config", "var", "version", "check-ref-format"]);

/**
 * A command line only a shell can read: `git ls-files | wc -l` is two processes, and which paths the second touches is not in the string.
 */
const SHELL_SYNTAX = /[|&;<>()$`\\"'*?[\]{}~!#\n]/;

/**
 * Any other child process is the whole repository, since what it reads is invisible here, and an unverifiable declaration is the one this check refuses.
 * @param state the observer's state, which the reads go into
 * @param file the program being spawned
 * @param rest the arguments after `file`, in whichever overload was used
 */
export function recordSpawn(state: WalkScopeState, file: unknown, rest: unknown[]) {
  const arguments_ = Array.isArray(rest[0]) ? rest[0] : [];
  const options = (
    rest.find((r) => r !== null && typeof r === "object" && !Array.isArray(r)) as SpawnOptions | undefined);
  const name = basename(String(file));
  if (options?.shell) recordCommandLine(state, [file, ...arguments_].join(" "), options);
  else if (basename(String(file)) === "git") recordGit(state, arguments_, options);
  else state.observedReads.add(unbounded(`a child process, \`${name}\`, whose reads are not visible here`));
}

/**
 * Run from somewhere else, such as a fixture repository in a temp directory, git reads nothing here unless something points it back.
 * @param state the observer's state, which the reads go into
 * @param arguments_ the git command line's words, after `git`
 * @param options the spawn or exec options, which may name the working directory and environment
 */
function recordGit(state: WalkScopeState, arguments_: unknown[], options: CommandOptions | undefined) {
  const git = gitInvocation(arguments_.map(String), baseOf(options?.cwd));
  if (repositoryPath(git.where, git.where) === null) {
    if (pointedBackHere(git, options)) state.observedReads.add(unbounded(`git ${git.subcommand}, pointed back at this checkout`));
    return;
  }
  if (git.subcommand === undefined || POPULATION_FREE_GIT.has(git.subcommand)) return;
  const pathspecs = gitPathspecs(git.subcommand, git.rest);
  if (pathspecs === null) { state.observedReads.add(unbounded(`git ${git.subcommand}`)); return; }
  if (pathspecs.length === 0) recordListing(state, ".", git.where);
  for (const spec of pathspecs) recordGlob(state, spec, { cwd: git.where });
}

/**
 * A git run from OUTSIDE this checkout that is pointed back at it anyway: by `--git-dir` or `--work-tree`, by a `GIT_*` variable in the environment it runs with (git exports `GIT_DIR` into every hook), or by an operand, as a clone source is.
 * @param invocation the git run: where it runs, its redirects and its arguments
 * @param invocation.where the directory it runs from
 * @param invocation.redirects the values of `--git-dir` and `--work-tree`
 * @param invocation.rest its arguments after `git`'s own options
 * @param options the spawn or exec options, whose environment may hold `GIT_*` variables
 */
function pointedBackHere({ where, redirects, rest }: GitRunParts, options: EnvironmentOption | undefined) {
  const environment = ((options?.env ?? process.env) as Record<string, unknown>);
  const fromEnvironment = Object.entries(environment)
    .filter(([key, value]) => key.startsWith("GIT_") && typeof value === "string")
    .flatMap(([, value]) => String(value).split(delimiter));
  const operands = rest.filter((argument) => !argument.startsWith("-"));
  return [...redirects, ...fromEnvironment, ...operands].some((value) => pointsHere(value, where));
}

export function recordCommandLine(state: WalkScopeState, command: unknown, options: CommandOptions | undefined) {
  const line = String(command).trim();
  if (/^git\s/.test(line) && !SHELL_SYNTAX.test(line)) recordGit(state, line.split(/\s+/).slice(1), options);
  else state.observedReads.add(unbounded(`a shell ran \`${line.slice(0, 60)}\``));
}
