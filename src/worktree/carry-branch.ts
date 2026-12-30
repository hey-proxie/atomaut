// @ts-check
/**
 * This is not a licence to write into somebody's branch generally: the escalation window authorises a carry, and the ref-lock keeps it safe whoever invokes this.
 * The ref-lock is read, never forced past, and the CLI never takes a force flag, so a caller cannot push over the owner's own push.
 * The file touches only the throwaway worktree it creates and removes, so an owner who is mid-flight keeps their branch.
 * Its imports are relative, not package specifiers, because this file runs without node_modules or a completed build.
 */
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { parseWorktreeList } from "../lib/git/worktree-git.ts";
import type { CarryArguments, CarryFailure, CarryMainDependencies, CommandRunDependencies, TextSink } from "./carry-branch.types.ts";
import { defaultRun } from "./carry-branch/command-run.ts";
import { carryBranch } from "./carry-branch/detached-carry.ts";
import { noteCarryOnPr } from "./carry-branch/pull-note.ts";
import { stampWorktree } from "./worktree-owner-program.ts";

/**
 * The CLI's exit codes, each saying whether the push reached the remote, since a caller reads the code first. NOT_CARRIED means nothing was pushed, and a failure after the push must never read as NOT_CARRIED.
 */
export const EXIT = Object.freeze({ CARRIED: 0, NOT_CARRIED: 1, USAGE: 2, CARRIED_NOT_NOTED: 3 });

/**
 * Is `branch` checked out in ANY worktree of this repository, right now? Reuses one parser of `git worktree list --porcelain`, since two independent parsers of the same output drift apart.
 *
 * It is informational, never a gate on `carryBranch`, since the detached technique works whether the branch is held or not.
 *
 * @param branch the branch name, without the `origin/` prefix
 * @param repositoryRoot the checkout whose worktrees are listed
 * @param deps the injected dependencies, all optional
 * @param deps.run the command runner, `defaultRun` by default
 */
export function branchCheckedOutLocally(branch: string, repositoryRoot: string, { run = defaultRun }: CommandRunDependencies = {}): boolean {
  const porcelain = run("git", ["worktree", "list", "--porcelain"], { cwd: repositoryRoot });
  return parseWorktreeList(porcelain).some((entry) => entry.branch === branch);
}

const writeOut: TextSink = (text) => { process.stdout.write(text); };
const writeError: TextSink = (text) => { process.stderr.write(text); };

export function main() {
  refuseUnknownFlags(["--carrier=", "--reason=", "--repo-root="],
    { entry: new URL("../commands/worktree/carry-branch-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/worktree/carry-branch-cli.ts" });
  process.exitCode = carryMain(process.argv.slice(2));
}

/**
 * The CLI's whole decision, returning its exit code instead of setting `process.exitCode`, so a test drives the real entry path with an injected `run`. `main` only guards the flags, reads argv and applies the code. See `EXIT` for what each code means.
 * @param argv the arguments after the script's own path
 * @param deps the injected dependencies, all optional
 * @param deps.run the command runner, `defaultRun` by default
 * @param deps.stamp the worktree stamper
 * @param deps.workDir an existing directory to carry in, instead of a fresh temp one
 * @param deps.cwd the directory the repository root falls back to
 * @param deps.out where the stdout text goes
 * @param deps.err where the stderr text goes
 */
export function carryMain(argv: string[], { run = defaultRun, stamp = stampWorktree, workDir, cwd = process.cwd(),
  out = writeOut, err: error = writeError }: CarryMainDependencies = {}): number {
  const carryArguments = readCarryArguments(argv);
  if (carryArguments === null) return usageExit(error);
  const result = carryBranch(carryArguments.repositoryRoot ?? cwd, carryArguments.branch, { run, stamp, workDir });
  if (!result.carried) return reportNotCarried(result, error);
  out(`CARRIED -- ${carryArguments.branch} merged with origin/main and pushed.\n${result.diffstat}\n`);
  return reportNote(carryArguments, out, error);
}

function usageExit(error: TextSink): number {
  error(usage());
  return EXIT.USAGE;
}

function reportNotCarried(result: CarryFailure, error: TextSink): number {
  error(`NOT CARRIED: ${result.reason}\n`);
  if (result.diffstat) error(`(the merge itself had already produced:\n${result.diffstat})\n`);
  return EXIT.NOT_CARRIED;
}

function reportNote(carryArguments: CarryArguments, out: TextSink, error: TextSink): number {
  const note = noteCarryOnPr(carryArguments.branch, carryArguments.carrier, { reason: carryArguments.reason });
  if (note.commented) {
    out(`Noted on PR #${note.prNumber}.\n`);
    return EXIT.CARRIED;
  }
  error(`CARRIED, NOT NOTED (exit ${EXIT.CARRIED_NOT_NOTED}) -- ${carryArguments.branch} WAS pushed; no note was left on its PR: `
    + `${note.reason}\n`);
  return EXIT.CARRIED_NOT_NOTED;
}

function usage() {
  return "Usage:\n"
    + "  node packages/agent-org/src/commands/worktree/carry-branch-cli.ts <branch> --carrier=<session> --reason=<text> [--repo-root=<dir>]\n";
}

/**
 * The carry's arguments, or `null` when the usage is not met.
 * @param argv the command's arguments after the script's own path
 */
function readCarryArguments(argv: string[]): CarryArguments | null {
  const flag = (name: string) => {
    const prefix = `--${name}=`;
    return argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
  };
  const [branch] = argv;
  const carrier = flag("carrier");
  const reason = flag("reason");
  const isIncomplete = !branch || branch.startsWith("--") || !carrier || !reason;
  if (isIncomplete) return null;
  return { branch, carrier, reason, repositoryRoot: flag("repo-root") };
}
