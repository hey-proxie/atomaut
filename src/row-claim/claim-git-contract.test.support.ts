/**
 * THE CONTRACT'S HARNESS: one list of steps, run against a real clone and the in-memory one. A step that changes a tree is followed, in both, by the worktree
 * list and the tree's status, so a command that succeeds in both and leaves them differently is caught. Each real command is one program; a file that uses
 * this stays under the end-to-end limit.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { present } from "../lib/present.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import type { Answer, Git, GitFailure, Side, Step } from "./claim-git-contract.test.support.types.ts";
import { memoryClaimGit } from "./claim-git-memory.test.support.ts";
import { FIXTURE } from "./claim-git-memory-state.test.support.ts";


const CHANGES = new Set(["merge", "worktree", "checkout", "switch", "commit", "reset", "clean", "branch"]);

/** Runs `steps` against real git and against the in-memory git, and holds the two to the same answers. */
export function assertAsGit(steps: Step[]): void {
  const [want, got] = [answersOf(realSide(), steps), answersOf(memorySide(), steps)];
  for (const [index, answer] of want.entries()) assert.equal(got[index], answer, `answer ${index}`);
  assert.equal(got.length, want.length);
}

/** Removes the file at `path` in the clone, as a person does. */
export const gone = (path: string): Step => ({ named: `${path} removed`, happens: ({ root }) => rmSync(join(root, "checkout", path), { recursive: true }) });

function answersOf(side: Side, steps: Step[]): string[] {
  const answer = answerer(side);
  return steps.flatMap((step) => answerStep(side, answer, step));
}

/** What `side` answers, with the parts that differ between two repositories (object names, times and the root) named apart. */
function answerer(side: Side): Answer {
  const names = new Map<string, string>();
  const named = (sha: string) => names.get(sha) ?? present(names.set(sha, `commit-${names.size}`).get(sha), "the name given to the commit");
  return (folder, commandArguments) => said(side.git, join(side.root, folder), commandArguments).replaceAll(side.root, "<root>").replaceAll(/\b[0-9a-f]{40}\b/g, named).replaceAll(/\b\d{10}\b/g, "<time>");
}

/**
 * The output of `git` asked `commandArguments` in `cwd`, or its exit status. What a command says to a person is not read ({@link read}): the state after it is.
 * @param git the git that runs the command
 * @param cwd the folder the command runs in
 * @param commandArguments the command's arguments
 */
function said(git: Git, cwd: string, commandArguments: string[]): string {
  try {
    return read(commandArguments, git(cwd, ...commandArguments));
  } catch (error) {
    return `exit ${(error as GitFailure).status ?? (error as Error).message}`;
  }
}

/**
 * The part of `out` that is read: of `diff --stat` the file names, and of the worktree list its trees in one order. `commandArguments` says which.
 * @param commandArguments the command that printed `out`
 * @param out what the command printed
 */
function read(commandArguments: string[], out: string): string {
  if (commandArguments.includes("--stat")) return out.split("\n").filter((line) => line.includes("|")).map((line) => line.split("|", 1)[0].trim()).join(",");
  if (commandArguments[1] === "list") return out.trim().split("\n\n").toSorted(compareCodeUnits).join("\n\n");
  return CHANGES.has(commandArguments[0]) && !commandArguments.includes("--list") ? "" : out.trim();
}

function answerStep(side: Side, answer: Answer, step: Step): string[] {
  if (Array.isArray(step)) return answerCommand(answer, "checkout", step);
  if ("args" in step) return answerCommand(answer, step.in, step.args);
  if ("write" in step) return write(join(side.root, "checkout", step.write), step.text);
  step.happens(side);
  return [`${step.named} happened`];
}

function answerCommand(answer: Answer, folder: string, commandArguments: string[]): string[] {
  const out = `${commandArguments.join(" ")} -> ${answer(folder, commandArguments)}`;
  if (!CHANGES.has(commandArguments[0]) || commandArguments.includes("list") || commandArguments.includes("--list")) return [out];
  const where = commandArguments[0] === "worktree" ? "checkout" : folder;
  return [out, `trees: ${answer("checkout", ["worktree", "list", "--porcelain"])}`, `status: ${answer(where, ["status", "--porcelain"])}`];
}

function write(path: string, text: string): string[] {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return [`wrote ${text}`];
}

function realSide(): Side {
  const root = realpathSync(temporaryDirectoryForFile("git-contract-real-"));
  cloneWithOneCommit(machineGit, root);
  return { git: machineGit, root };
}

/**
 * Runs the machine's git in `cwd` with no `GIT_*` of the caller's, so a run inside a git hook cannot reach the repository it was started from. Returns what git printed.
 * @param cwd the checkout or bare copy git runs in
 * @param commandArguments git's arguments
 */
export function machineGit(cwd: string, ...commandArguments: string[]): string {
  const environment = sandboxGitEnvironment({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  return execFileSync("git", commandArguments, { cwd, encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"] });
}

/** A clone at `checkout` in `root` of a bare origin, with `f.txt` committed on `main` and pushed, as `git` makes it. */
function cloneWithOneCommit(git: Git, root: string): void {
  const clone = join(root, "checkout");
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", `${clone}-origin.git`);
  git(root, "clone", "--quiet", `${clone}-origin.git`, clone);
  identify(clone);
  writeFileSync(join(clone, "f.txt"), "one\n");
  for (const commandArguments of [["add", "f.txt"], ["commit", "--quiet", "-m", "one"], ["push", "--quiet", "origin", "main"], ["remote", "set-head", "origin", "main"]]) git(clone, ...commandArguments);
}

/** The identity the in-memory clone has, and no other: git may not guess one. Takes `clone`. */
function identify(clone: string): void {
  const settings = ["[user]", `name = ${FIXTURE.name}`, `email = ${FIXTURE.email}`, "useConfigOnly = true", ""];
  writeFileSync(join(clone, ".git", "config"), settings.join("\n"), { flag: "a" });
}

function memorySide(): Side {
  const root = realpathSync(temporaryDirectoryForFile("git-contract-memory-"));
  const memory = memoryClaimGit();
  memory.clone(join(root, "checkout"), { "f.txt": "one\n" });
  return { git: memory.git, root, memory };
}
