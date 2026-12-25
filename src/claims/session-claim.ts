#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: session:claim -- the person's own interactive session claims the checkout it stands in, so `pr:open` can label its pull request (A11-464)
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { originRepositoryOf } from "../pulls/pr-open.ts";
import { TICKET_ENV } from "../ticket-mode/worktree-command.ts";
import { INTERACTIVE_SESSION, OWNER_FILE, stampWorktree, worktreeOwner } from "../worktree/worktree-owner.ts";
import type { ClaimDependencies, ClaimResult } from "./session-claim.types.ts";

function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut session:claim" });
  const tree = process.cwd();
    const result = sessionClaim({ env: process.env, tree, git: gitIn(tree), code: homeProjectDeclaration().code, owner: worktreeOwner, stamp: stampWorktree });
  (result.ok ? process.stdout : process.stderr).write(`${result.message}\n`);
  if (!result.ok) process.exitCode = 2;
}

/**
 * Claims `dependencies.tree` for the person's interactive session, or says why it cannot, and writes the stamp only on success.
 * `pr:open` refuses a pull request that names no owner, and a ticket run or a named session already has one, so the person's own terminal session claims its tree here.
 *
 * @param dependencies what the claim reads and writes: the environment, the tree, git, the declared repositories, the owner reader and the stamp writer
 */
export function sessionClaim(dependencies: ClaimDependencies): ClaimResult {
  const refused = (why: string): ClaimResult => ({ ok: false, message: `session:claim: REFUSED -- ${why} Nothing was stamped.` });
  const otherSession = otherSessionReason(dependencies.env);
  if (otherSession !== null) return refused(otherSession);
  const repository = originRepositoryOf(dependencies.git, dependencies.code);
  if (repository === undefined) return refused("this checkout's `origin` is no repository the project declares, so there is no pull request to own.");
  const taken = takenTreeReason(dependencies);
  if (taken !== null) return refused(taken);
  dependencies.stamp(dependencies.tree, INTERACTIVE_SESSION);
  return { ok: true, message: `session:claim: ${dependencies.tree} is the interactive session's (${INTERACTIVE_SESSION}) in ${repository}; \`pr:open\` labels its pull request \`${SESSION_PREFIX}${INTERACTIVE_SESSION}\`.` };
}

function otherSessionReason(environment: ClaimDependencies["env"]): string | null {
  const ticket = environment[TICKET_ENV.key];
  if (ticket) {
    return `this is a ticket run (${ticket}), which owns its pull request already; only the person's own interactive session claims a tree.`;
  }
  if (environment.A11Y_SESSION) {
    return `\`A11Y_SESSION\` names \`${environment.A11Y_SESSION}\`, so this is a named session of the org, not the person's own interactive one.`;
  }
  return null;
}

function takenTreeReason({ owner, tree }: ClaimDependencies): string | null {
  const current = owner(tree);
  if (current !== null && current !== INTERACTIVE_SESSION) {
    return `${OWNER_FILE} already names \`${current}\`, so this tree is that session's.`;
  }
  return null;
}

const gitIn = (cwd: string) => (commandArguments: string[]): string => execFileSync("git", commandArguments, { cwd, encoding: "utf8", env: sandboxGitEnvironment() }).trim();

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
