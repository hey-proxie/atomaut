// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print which session stamped a worktree, so a session can tell whose tree it is standing in
/**
 * The command note above goes on: before it moves HEAD, and where that tree's `@a11ign/*` resolve -- `pnpm run worktree:whose [-- <path>]`, and stamp the tree you just made with `pnpm run worktree:stamp [-- <path>]`.
 */

import { writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { OWNER_FILE, worktreeOwner } from "./worktree-owner-file.ts";
import type { StampDependencies, WhoseDependencies } from "./worktree-owner.types.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { resolutionLines } from "./worktree-scopes.ts";

export { OWNER_FILE, worktreeOwner } from "./worktree-owner-file.ts";


/**
 * THE OWNER THE PERSON'S OWN CLAUDE SESSION STAMPS ITS TREE WITH. A ticket run is its own owner and a row's session is named by its row; a session the
 * person talks to in a terminal is neither, and had no legitimate way to be a pull request's owner. `session:claim` writes this name, through `stampWorktree`
 * like `row-claim` does, and `pr:open` labels the pull request `session:interactive`.
 */
export const INTERACTIVE_SESSION = "interactive";

/**
 * `pnpm run worktree:whose [-- <path>]` reads; `pnpm run worktree:stamp [-- <path>]` writes. Both default
 * to the tree you are standing in.
 * Owning a tree is not the whole of safe to work in: a tree that is yours can still resolve its scoped packages to another checkout, so a suite run in it measures that checkout. That is reported, never refused.
 * The flag guard refuses an unknown flag, since a mistyped `--stamp` would otherwise fall through to a read that writes nothing.
 */
export function main() {
  refuseUnknownFlags(["--stamp"], { entry: import.meta.url, command: "pnpm run worktree:whose <path>" });
  const arguments_ = process.argv.slice(2);
  const target = arguments_.find((a) => !a.startsWith("--")) ?? process.cwd();
  const session = process.env.A11Y_SESSION;
  if (arguments_.includes("--stamp")) return stamp(target, session);
  const asking = session ?? "(no A11Y_SESSION set)";
  process.stdout.write(`${whoseWorktree(target, asking)}\n`);
  for (const line of resolutionLines(target)) process.stdout.write(`${line}\n`);
}

/**
 * What `worktree:whose` prints. Three answers, never two. A tree made before stamps existed answers UNSTAMPED, since a stamp invented for it now would name whoever ran the sweep that made it.
 *
 * @param worktree the worktree whose owner is asked
 * @param asking the session running the command
 * @param [deps] the seams for the owner read
 * @param deps.owner the function that reads a worktree's owner, or null when it has none
 * @returns the line to print
 */
export function whoseWorktree(worktree: string, asking: string, { owner = worktreeOwner }: WhoseDependencies = {}): string {
  const who = owner(worktree);
  if (who === null) {
    return `${worktree}: UNSTAMPED -- nobody recorded an owner. That is not "free": every worktree made `
      + "before #1128 answers this, and reading it as unowned is the substitution this stamp exists to stop.";
  }
  if (who === asking) return `${worktree}: yours (${who}).`;
  return `${worktree}: ${who}'s -- NOT yours. Moving HEAD here leaves their files correct for a different `
    + "commit, and their next command answers honestly about the wrong tree.";
}

/**
 * The writer, reached from `--stamp`. Extracted so `main` stays one level of abstraction, and because
 * the refusal below is the interesting half rather than the write.
 * A stamp naming nobody is worse than no stamp: a placeholder would read as an owner, so the write is refused instead.
 *
 * @param target the worktree to stamp
 * @param session the session to record, from A11Y_SESSION, or undefined when it is not set
 */
function stamp(target: string, session: string | undefined) {
  if (!session) return refuseStamp("worktree:stamp: A11Y_SESSION is not set, so there is no owner to record. "
    + "Refusing rather than stamping a placeholder -- UNSTAMPED is a true answer and "
    + "`(no A11Y_SESSION set)` would read as an owner.\n");
  if (session === INTERACTIVE_SESSION) return refuseStamp(`worktree:stamp: \`${INTERACTIVE_SESSION}\` is the person's own session, which only \`atomaut session:claim\` stamps (A11-464).\n`);
  stampWorktree(target, session);
  process.stdout.write(`${target}: stamped ${session}.\n`);
}

function refuseStamp(refusal: string) {
  process.stderr.write(refusal);
  process.exitCode = 2;
}

/**
 * Writes a worktree's owner file. Scratchpad trees are named for their row, not their session, so their path gives no owner and they need a stamp.
 * A stamp is advisory, not enforcing: it answers whose tree this is, not whether anyone is using it, and a refusal on it would answer the second question with the first.
 *
 * @param worktree the tree to stamp
 * @param session the session that owns it
 * @param [deps] the seams for the write
 * @param deps.write writes the owner file; a seam for a test
 */
export function stampWorktree(worktree: string, session: string, { write = writeFileSync }: StampDependencies = {}) {
  write(join(worktree, OWNER_FILE), `${session}\n`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
