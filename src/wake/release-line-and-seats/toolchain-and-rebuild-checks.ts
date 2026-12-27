/**
 * The rebuild-check switch, the toolchain check a claimed tree must pass before its worker starts, and the row comment that says why a tree was refused.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { decisionSwitchesPath, readSwitches } from "../../decisions/decision-provider.ts";
import { printDiagnostic, processState } from "../../routes/triage-provider.ts";
import { HOME_SETTINGS } from "../../project/project-config.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import { rows } from "../../plugins/rows.ts";
import { defaultGh, guardedGh } from "../exit-and-limits.ts";
import { rowRefOfOrder } from "../pull-request-spawn-orders/order-row-ref.ts";
import { type ToolchainGate } from "../pull-request-spawn-orders/spawn-seams.types.ts";
import { rowComments } from "../merge-queue-wait/row-label-reask.ts";
import { attempt } from "../../lib/attempt.ts";
import type { ClaimRefusalOptions } from "./spawn-claimability-and-refusals.types.ts";
import type { ToolchainCommentInput, ToolchainRefusalInput, WorktreeToolchainOptions } from "./toolchain-and-rebuild-checks.types.ts";
/** The key in `decisions.json` that turns the rebuild check ON. Absent, or any value but `true`, is OFF: a claimed tree is handed over as it is, as before. */
export const REBUILD_CHECK_SWITCH = "worktree.rebuildCheck";

/**
 * Whether the rebuild check is ON. `readSwitches` types its keys as decision uses and this key is not one, so the key is read by name here; the file's
 * contract (booleans only) is what makes that safe.
 *
 * @param path the decision switches file, `decisionSwitchesPath(HOME_SETTINGS)` by default
 */
export function isRebuildCheckOn(path: string = decisionSwitchesPath(HOME_SETTINGS)): boolean {
  const switches: Record<string, unknown> = readSwitches(path, { diagnostic: printDiagnostic, state: processState, read: readFileSync });
  return switches[REBUILD_CHECK_SWITCH] === true;
}

/**
 * The reason a claimed tree is NOT ready for its worker, or `null` when it is. A tree with no `package.json` has no toolchain to resolve, so it is not refused.
 * `exists` follows links, so a `node_modules` link that resolves nothing reads as absent, and that is the cause named.
 * `install` is what the claim reported doing to the tree (agent-org#1265), so the reason says why the install did not leave one; `no install ran` when it reported none.
 *
 * @param tree the claimed tree
 * @param options the seams the check goes through, each optional
 * @param options.exists whether a path exists, following links
 * @param options.install what the claim reported doing to the tree
 */
export function worktreeToolchainReason(tree: string, { exists = existsSync, install = "no install ran" }: WorktreeToolchainOptions = {}): string | null {
  if (!exists(join(tree, "package.json")) || exists(join(tree, "node_modules", "typescript", "package.json"))) return null;
  return `\`typescript\` does not resolve from ${join(tree, "node_modules")}: the worktree's node_modules is absent, or a link that resolves nothing; the claim's install: ${install}`;
}

/**
 * A ROW WHOSE WORKTREE IS REFUSED IS WRITTEN ON THE ROW, once per cause, so its owner reads why it was not started instead of finding a silent skip (#1169).
 * A KEYED ROW IS NOT WRITTEN ON, for the reason {@link sayClaimRefusal} gives: {@link rowComments} reads the first tracker's repository.
 *
 * @param options the seams the write goes through, each optional
 * @param options.run the runner of GitHub's commands, `defaultGh` by default
 * @param options.post the writer of a comment on the row, `guardedGh` by default
 * @param options.warn where a warning line goes
 */
export function sayToolchainRefusal({ run = defaultGh, post = guardedGh, warn = (line) => { process.stderr.write(`${line}\n`); } }: ClaimRefusalOptions = {}): ToolchainGate["refused"] {
  return (order, reason) => sayRefusal({ order, reason, run, post, warn });
}

function sayRefusal({ order, reason, run, post, warn }: ToolchainRefusalInput): void {
  const ref = rowRefOfOrder(order);
  if (ref === null || ref.key !== "") return;
  const marker = `<!-- worktree-not-ready:${ref.number}:${createHash("sha256").update(reason).digest("hex").slice(0, 8)} -->`;
  const written = attempt(() => commentRefusal({ number: ref.number, marker, reason, run, post }));
  if (!written.ok) warn(`wake: could not write #${ref.number}'s worktree refusal on the row (${firstLine(written.error)}) -- the journal line stands and the next tick tries again.`);
}

function commentRefusal({ number, marker, reason, run, post }: ToolchainCommentInput): void {
  if (rowComments(number, marker, run).some((c) => c.marked)) return;
  rows().commentOnRow({ number, run: post, body: `${marker}\n**This \`ready\` row was NOT started this tick: its worktree is not ready for a worker.** ${reason}\n\n`
    + "The wake checks the worktree before it starts a worker in it, and offers the row again every tick; a worker starts on the first tick the check passes. "
    + "This is written once for this cause." });
}
