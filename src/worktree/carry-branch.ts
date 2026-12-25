#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: carry a stalled agent/* branch from a DETACHED checkout -- merge origin/main in and push, without ever checking the branch out locally, so it cannot collide with wherever its owner already has it (#656)
/**
 * This is not a licence to write into somebody's branch generally: the escalation window authorises a carry, and the ref-lock keeps it safe whoever invokes this.
 * The ref-lock is read, never forced past, and the CLI never takes a force flag, so a caller cannot push over the owner's own push.
 * The file touches only the throwaway worktree it creates and removes, so an owner who is mid-flight keeps their branch.
 * Its imports are relative, not package specifiers, because this file runs without node_modules or a completed build.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { REPO } from "../project/project-identity.ts";
import { parseWorktreeList } from "../lib/worktree-git.ts";
import { stampWorktree } from "./worktree-owner.ts";
import { recordRemoval } from "./worktree-removal-log.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import type {
  CarryArguments, CarryBranchDependencies, CarryFailure, CarryMainDependencies, CarryNoteOptions, CarryNoteResult, CarryResult, CommandRun,
  CommandRunDependencies, DetachedCarry, PullLookup, PullNote, ScratchRemoval, ScratchRemovalDependencies, ScratchRemovalLine, TextSink,
} from "./carry-branch.types.ts";

/**
 * Runs a program behind the leak guard. The guard sits in the spawn helper, not at each call site, so no call can skip it.
 * @param command the program to run
 * @param commandArguments its arguments
 * @param options the working directory, when one is given
 */
const defaultRun: CommandRun = (command, commandArguments, options = {}): string => {
  assertNoLeakInArgv(command, commandArguments);
  return execFileSync(command, commandArguments, { ...options, env: sandboxGitEnvironment(), encoding: "utf8" });
};

/** What `execFileSync` let a program print before it cut it off (1 MiB), which the note has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this tool always ran it: with the git variables of a hook taken off, behind the leak guard so every call is covered, and with what the program says on stderr let through, as `execFileSync` let it.
 */
const codeHostRun = (): RowsRun => rows().runnerWith({ withoutGitEnv: true, maxBuffer: EXEC_FILE_BUFFER, guard: (arguments_) => assertNoLeakInArgv(rows().command, [...arguments_]) });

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

function main() {
  refuseUnknownFlags(["--carrier=", "--reason=", "--repo-root="],
    { entry: import.meta.url, command: "node packages/agent-org/src/worktree/carry-branch.ts" });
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

/**
 * Opens a DETACHED worktree at `origin/<branch>`'s current tip, never the branch name itself, so it cannot collide with a worktree that already has that branch checked out. It merges `origin/main` into it and pushes the result straight back to `refs/heads/<branch>`.
 *
 * It reads the diffstat as well as the exit code, since a merge can exit clean while dropping another side's files. The diffstat is computed between the branch's own pre-merge tip and the merged result, so it names exactly what `origin/main` contributed.
 *
 * Never `--force` or `--force-with-lease`, anywhere in this function: a plain push is git's own compare-and-swap on the remote ref, so a push that lands first wins, and `carried: false` reports that refusal rather than reaching past it.
 *
 * The tree is stamped at once, since the cleanup is best-effort and an unstamped tree is an unowned one. A failed stamp is reported and never fatal, since the stamp is advisory by design.
 *
 * Identity is set per command, never by `git config`, since a config write lands wherever `GIT_DIR` resolves.
 *
 * @param repositoryRoot a real checkout of this repository to run `git worktree add` from
 * @param branch the bare branch name, e.g. "agent/pre-push-delete-583", with no `origin/` prefix
 * @param deps the injected dependencies, all optional
 * @param deps.run the command runner, `defaultRun` by default
 * @param deps.workDir an existing directory to use instead of a fresh temp one, which is then not cleaned up, for tests that inspect the carrying worktree
 * @param deps.stamp the worktree stamper
 * @param deps.record the removal log's writer, a seam so a test can read the line
 */
export function carryBranch(repositoryRoot: string, branch: string, { run = defaultRun, workDir, stamp = stampWorktree, record = recordRemoval }: CarryBranchDependencies = {}): CarryResult {
  const directory = workDir ?? makeScratchDirectory();
  try {
    return carryInDetached({ repositoryRoot, branch, directory, run, stamp });
  } finally {
    if (!workDir) removeCarryScratch(directory, repositoryRoot, { run, record });
  }
}

/** A fresh, real temp directory of this call's own making. */
function makeScratchDirectory(): string {
  const parent = join(tmpdir(), "carry-branch-");
  return realpathSync(mkdtempSync(parent));
}

function carryInDetached(carry: DetachedCarry): CarryResult {
  const prepared = prepareDetached(carry);
  if (prepared !== null) return { carried: false, reason: prepared };
  const { run, directory } = carry;
  const beforeTip = run("git", ["rev-parse", "HEAD"], { cwd: directory }).trim();
  const merged = mergeMain(carry);
  if (merged !== null) return { carried: false, reason: merged };
  const diffstat = run("git", ["diff", "--stat", `${beforeTip}..HEAD`], { cwd: directory });
  const pushed = pushCarried(carry);
  if (pushed !== null) return { carried: false, diffstat, reason: pushed };
  return { carried: true, diffstat };
}

function prepareDetached(carry: DetachedCarry): string | null {
  const added = addDetachedWorktree(carry);
  if (added !== null) return added;
  stampDetached(carry);
  return fetchMain(carry);
}

function addDetachedWorktree(carry: DetachedCarry): string | null {
  const { run, repositoryRoot, branch, directory } = carry;
  try {
    run("git", ["worktree", "add", "--detach", directory, `origin/${branch}`], { cwd: repositoryRoot });
    return null;
  } catch (error) {
    return `could not open a detached checkout of origin/${branch} -- ${errorMessage(error)}`;
  }
}

function stampDetached(carry: DetachedCarry): void {
  const { stamp, directory } = carry;
  try {
    stamp(directory, process.env.A11Y_SESSION ?? "row-carry");
  } catch (error) {
    process.stderr.write(`carry-branch: could not stamp ${directory} -- ${errorMessage(error)}\n`);
  }
}

function fetchMain(carry: DetachedCarry): string | null {
  const { run, directory } = carry;
  try {
    run("git", ["fetch", "origin", "main"], { cwd: directory });
    return null;
  } catch (error) {
    return `could not fetch origin/main -- ${errorMessage(error)}`;
  }
}

function mergeMain(carry: DetachedCarry): string | null {
  const { run, directory } = carry;
  try {
    run("git", ["-c", "user.name=row-carry", "-c", "user.email=row-carry@agent-org.invalid",
      "merge", "origin/main", "--no-edit"], { cwd: directory });
    return null;
  } catch (error) {
    return `merge failed -- ${errorMessage(error)}`;
  }
}

function pushCarried(carry: DetachedCarry): string | null {
  const { run, directory, branch } = carry;
  try {
    run("git", ["push", "origin", `HEAD:refs/heads/${branch}`], { cwd: directory });
    return null;
  } catch (error) {
    return `push refused -- this is the ref-lock working as intended: the branch moved under this `
      + `carry, so the owner's own push (or another carry) won the race. Read it, never force past `
      + `it. ${errorMessage(error)}`;
  }
}

/**
 * @param error the thrown value
 * @returns the error's message
 */
function errorMessage(error: unknown): string {
  return (error as Error).message;
}

/**
 * Removes the carry's throwaway detached worktree, with its line in the removal log: `removing` before the delete, `removed` or `failed` after, so a later session can read who removed a tree.
 *
 * It is best-effort because it runs in `carryBranch`'s `finally`, where a throw would replace the carry's own result. A line that cannot be written leaves the tree in place, since a delete nobody can see is the defect the log exists to end.
 *
 * The scratch directory is a fresh temp dir of this call's own making, never a worktree a row's claim created, and nothing of value survives only in it, since a successful carry has already pushed everything that mattered.
 * @param directory the carry's throwaway detached worktree
 * @param repositoryRoot the repository the worktree is removed from
 * @param deps the object with `run`, `record`
 * @param deps.run the command runner, for the removal git call
 * @param deps.record the removal log's writer, `removing` before and `removed` or `failed` after
 */
function removeCarryScratch(directory: string, repositoryRoot: string, { run, record }: ScratchRemovalDependencies) {
  const line: ScratchRemovalLine = { path: directory, caller: "carry-branch.ts carryBranch", reason: "the carry's throwaway detached worktree (#656)" };
  if (!didLogRemoving(line, directory, record)) return;
  logRemoved({ ...line, ...removeScratchTree(directory, repositoryRoot, run) }, directory, record);
}

function didLogRemoving(line: ScratchRemovalLine, directory: string, record: typeof recordRemoval): boolean {
  try {
    record({ ...line, event: "removing" });
    return true;
  } catch (error) {
    process.stderr.write(`carry-branch: the removal log could not be written, so ${directory} was left in place -- ${errorMessage(error)}\n`);
    return false;
  }
}

function removeScratchTree(directory: string, repositoryRoot: string, run: CommandRun): ScratchRemoval {
  try {
    run("git", ["worktree", "remove", "--force", directory], { cwd: repositoryRoot });
    return { event: "removed" };
  } catch (error) {
    return { event: "failed", detail: errorMessage(error) };
  }
}

function logRemoved(entry: ScratchRemovalLine & ScratchRemoval, directory: string, record: typeof recordRemoval): void {
  try {
    record(entry);
  } catch (error) {
    process.stderr.write(`carry-branch: could not record that ${directory} was ${entry.event} -- ${errorMessage(error)}\n`);
  }
}

/**
 * Finds the open PR for `branch` and leaves a comment naming who carried it and why, since the owner learns from the PR itself, not from a message that may go unread.
 * The code host is reached inside each guarded step: a failure is reported as a lookup that failed, never thrown after the push landed, since a throw would exit 1, which means NOT_CARRIED.
 * @param branch the branch whose open PR gets the note
 * @param carrier this session's own name
 * @param options the reason, and the injected dependencies, all optional
 * @param options.reason why the carry happened, the escalation window named
 * @param options.gh the code host's runner; when absent, one is made when first needed
 */
export function noteCarryOnPr(branch: string, carrier: string, options: CarryNoteOptions): CarryNoteResult {
  const { reason, gh } = options;
  const lookup = lookupPullNumber(branch, gh);
  if ("failure" in lookup) return { commented: false, reason: lookup.failure };
  const { prNumber } = lookup;
  if (prNumber === null) {
    return { commented: false, reason: `no open PR found for ${branch} -- nothing to comment on` };
  }
  const failure = postCarryNote({ prNumber, branch, body: `Carried by \`${carrier}\` from a detached checkout: ${reason}`, gh });
  if (failure !== null) return { commented: false, reason: failure };
  return { commented: true, prNumber };
}

function lookupPullNumber(branch: string, gh: RowsRun | undefined): PullLookup {
  try {
    return { prNumber: rows().openPullNumberOfBranch({ repo: REPO, branch, run: gh ?? codeHostRun() }) };
  } catch (error) {
    return { failure: `could not look up the open PR for ${branch} -- ${errorMessage(error)}` };
  }
}

function postCarryNote(note: PullNote): string | null {
  try {
    rows().commentOnPull({ repo: REPO, number: note.prNumber, body: note.body, run: note.gh ?? codeHostRun() });
    return null;
  } catch (error) {
    return `found PR #${note.prNumber} for ${note.branch}, but could not post the note on it -- ${errorMessage(error)}`;
  }
}

function usage() {
  return "Usage:\n"
    + "  node packages/agent-org/src/worktree/carry-branch.ts <branch> --carrier=<session> --reason=<text> [--repo-root=<dir>]\n";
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
