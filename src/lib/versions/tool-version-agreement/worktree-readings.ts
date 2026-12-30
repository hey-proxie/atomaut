/** Reading 2: the `agent-org` each worktree of a declared project resolves to. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { NOT_FOUND } from "../../test-runs/runner-comparison.ts";
import type { RunnerFact } from "../../test-runs/runner-comparison.types.ts";
import type { GitCall } from "../tool-version.types.ts";
import type { CodedError, WorktreeReaders } from "../tool-version-agreement.types.ts";
import { quietGit, why } from "./host-commands.ts";

export function worktreeFacts(checkout: string): RunnerFact[] {
  try {
    const isDeclared = mainDeclaresAgentOrg(checkout);
    return worktreePaths(checkout).filter((path) => existsSync(path)).map((path) => readWorktree(path, { declared: isDeclared }));
  } catch (error) {
    return [{ kind: "worktree", runner: checkout, unreadable: why(error) }];
  }
}

/** The worktrees of one checkout, from `git worktree list --porcelain`, those whose directory is gone (`prunable`) left out: they run nothing.
 * @param checkout the checkout whose worktrees are listed
 * @param git runs a git command in the checkout
 */
export function worktreePaths(checkout: string, git: GitCall = quietGit(checkout)): string[] {
  return git(["worktree", "list", "--porcelain"]).split("\n\n").filter((block) => block.trim() !== "" && !/^prunable\b/m.test(block))
    .map((block) => (/^worktree (.+)$/m.exec(block) as RegExpExecArray)[1]);
}

/**
 * WHETHER THE PROJECT'S `main` STILL DEPENDS ON `agent-org`, in any group of its `package.json`, as `origin/main` holds it: that is what says "the removal row (#3534) has merged", and it is read
 * ONCE for the project because a worktree's own `package.json` is whatever branch it is on (a worktree cut before the pin existed declares none and still resolves the shared copy). An unreadable
 * `main` is `true`: the answer then is the version comparison, which signals on any copy that is not the newest, and not a silence.
 * @param checkout the project's checkout
 * @param git runs a git command in the checkout
 */
export function mainDeclaresAgentOrg(checkout: string, git: GitCall = quietGit(checkout)): boolean {
  try {
    const manifest = JSON.parse(git(["show", "origin/main:package.json"]));
    return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].some((group) => manifest[group]?.["agent-org"] !== undefined);
  } catch {
    return true;
  }
}

/**
 * READING 2, ONE WORKTREE: the `version` of `node_modules/agent-org/package.json` (read THROUGH the symlink a worktree's `node_modules` is), `null` when it resolves to nothing. `declared` is
 * the PROJECT's ({@link mainDeclaresAgentOrg}) and rides on the fact.
 * @param path the worktree
 * @param options the reader's options
 * @param options.declared whether the project declares the dependency
 * @param options.read reads a file, a seam for a test
 */
export function readWorktree(path: string, { declared = true, read = (file) => readFileSync(file, "utf8") }: WorktreeReaders = {}): RunnerFact {
  try {
    return { kind: "worktree", runner: path, resolved: JSON.parse(read(join(path, "node_modules", "agent-org", "package.json"))).version ?? NOT_FOUND, declared };
  } catch (error) {
    if ((error as CodedError | undefined)?.code === "ENOENT") return { kind: "worktree", runner: path, resolved: NOT_FOUND, declared };
    return { kind: "worktree", runner: path, unreadable: why(error) };
  }
}
