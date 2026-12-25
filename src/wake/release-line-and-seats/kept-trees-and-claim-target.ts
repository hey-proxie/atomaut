/**
 * The trees a claim adopts or leaves behind: a kept record whose tree is gone, the tree a replacement is built in, where a claim makes its tree, and the keyed clone of a tracker.
 */
import { join } from "node:path";
import { worktreeOwner } from "../../worktree/worktree-owner.ts";
import { type RowRef } from "../exit-and-limits.ts";
import { type ClaimedRow } from "../pull-request-spawn-orders.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import { reviewCloneOf } from "../reviewer-tokens-and-checkouts.ts";
import type { Exec } from "./claim-spawner.types.ts";
import { verdictLine } from "./claim-launch-and-release.ts";
/** A branch slug is a hint to a human reading the branch list, so a few words of the title are enough. */
const SLUG_WORDS = 4;
const SLUG_MAX_CHARS = 40;

/**
 * #3892: THE TREE A REPLACEMENT IS BUILT IN, when no release left a record of one. The gate offered the row for a branch whose pull request was CLOSED unmerged
 * and says which branches (`order.replaces`); the previous holder's tree is on the host, still on that branch, and `--adopt` is the one claim #2014 leaves open for a
 * branch that is on `origin`. A release that recorded no branch or worktree (#3505's: "No branch or worktree is recorded") left `kept` nothing to answer, so the
 * spawn made a FRESH claim at `../wt-<row>` -- a path that already existed, or a branch #2014 refuses -- and was refused every tick.
 *
 * ONLY FOR AN ORDER THAT CARRIES `replaces`, and only a tree that is STAMPED (`.a11y-owner`) and READS: an unstamped tree is nobody's to adopt and a tree whose status cannot be read
 * could hold work this would then hide, so each is `null`, and the claim goes on as it did and says its own refusal. `row-claim` still decides (it re-checks the stamp and the branch).
 *
 * @param order the order, whose `replaces` names the branches of closed pull requests
 * @param order.replaces the closed pull requests' branches the order replaces
 * @param options the seams the git reads go through
 * @param options.exec the runner of git's commands
 * @param options.primary the primary checkout the list is read from
 * @param options.env the environment the reads run under
 */
export function treeOfClosedPrBranch(order: { replaces?: { branch: string; }[]; }, { exec, primary, env }: { exec: Exec; primary: string; env: Record<string, string>; }): KeptClaim | null {
  const wanted = (order.replaces ?? []).map(({ branch }) => branch);
  if (wanted.length === 0) return null;
  const listed = exec("git", ["worktree", "list", "--porcelain"], { cwd: primary, env });
  if (listed.status !== 0) return null;
  for (const block of listed.output.split("\n\n")) {
    const tree = treeOfBlock({ block, wanted, exec, env });
    if (tree !== null) return tree;
  }
  return null;
}

function treeOfBlock({ block, wanted, exec, env }: { block: string; wanted: string[]; exec: Exec; env: Record<string, string>; }): KeptClaim | null {
  const worktree = /^worktree (.+)$/m.exec(block)?.[1];
  const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
  if (worktree === undefined || branch === undefined || !wanted.includes(branch)) return null;
  const from = worktreeOwner(worktree);
  const status = exec("git", ["status", "--porcelain"], { cwd: worktree, env });
  const ahead = exec("git", ["rev-list", "--count", `origin/${branch}..HEAD`], { cwd: worktree, env });
  if (from === null || status.status !== 0 || ahead.status !== 0) return null;
  return { worktree, branch, from, at: Date.now(), why: "its pull request was closed unmerged",
    dirty: status.output.split("\n").filter((line) => line.trim() !== "").length, unpushed: Number(ahead.output.trim()) || 0, replaces: true };
}

/**
 * A KEPT RECORD WHOSE TREE IS GONE IS NO RECORD (#2864). A release keeps a tree "for the next instance" and records it; whoever later removes the
 * tree (a merge-cleanup sweep, `endFinishedSpares`, a person) removes the tree and nothing else, so the record outlived it and the branch stayed
 * behind -- and the claim that should have started afresh refused over that leftover local branch (`--branch=... ALREADY EXISTS locally`) every
 * tick, for over an hour on #2846. The record is dropped and the branch deleted with `-d`, never `-D`: git refuses a branch holding commits found
 * nowhere else, and that refusal STANDS -- the claim then names the branch, and a person decides.
 *
 *
 *
 * @param left the kept record, or null when there is none
 * @param options the seams the check and the drop go through
 * @param options.exists whether a path exists, following links
 * @param options.exec the runner of git's commands
 * @param options.primary the primary checkout the branch is deleted in
 * @param options.env the environment the git command runs under
 * @param options.forget drops the kept record
 * @returns `left` is the record still good to adopt; `note` says what a dropped one cost
 */
export function settleGoneKept(left: KeptClaim | null, { exists, exec, primary, env, forget }: { exists: (path: string) => boolean; exec: Exec; primary: string; env: Record<string, string>; forget: () => void; }): { left: KeptClaim | null; note: string | null; } {
  if (left === null || exists(left.worktree)) return { left, note: null };
  forget();
  const deleted = exec("git", ["branch", "-d", left.branch], { cwd: primary, env });
  const branch = deleted.status === 0 ? `deleted its merged branch ${left.branch}`
    : `left the branch ${left.branch}, which git would not delete with -d (${verdictLine(deleted.output)})`;
  return { left: null, note: `DROPPED the kept record for ${left.worktree}: the tree is gone; ${branch}` };
}

/**
 * WHAT THE SPAWNER CLAIMS AND WHERE (#2470): a fresh tree at `../wt-<row>` on `agent/<slug>-<row>`, or -- when a release left one for this
 * row and it is still on disk -- THAT tree, on the branch its work is on, claimed in place with `--adopt=<the holder it was taken from>`.
 * `row-claim` still decides: an adoption of a tree stamped by anyone but that holder is refused there, and the spawn says so.
 * Worktrees are named `wt-<key>-<n>`, so a claim in another tracker never shares the first tracker's row's directory (ADR 0040, decision 2); `--tracker` tells the claim whose row it is.
 *
 * @param target the row, its order, the role and the directories the claim goes in
 * @param target.ref the row the claim is for
 * @param target.order the order the row came from, whose title makes the branch's slug
 * @param target.order.title the row's title, when it has one
 * @param target.role the role the claim is made as
 * @param target.launchDir the linked worktree the claim is launched from
 * @param target.worktreesDir the directory the linked worktrees are made in
 * @param target.left the kept record to adopt, or null
 * @param target.exists whether a path exists, following links
 * @returns `args` are `row-claim`'s
 */
export function claimTarget({ ref, order, role, launchDir, worktreesDir, left, exists }: {
        ref: RowRef; order: { title?: string; }; role: string; launchDir: string; worktreesDir: string; left: KeptClaim | null;
        exists: (path: string) => boolean;
    }): { claimed: ClaimedRow; args: string[]; } {
  const { key, number: row } = ref;
  const qualified = key === "" ? `${row}` : `${key}-${row}`;
  const adopting = left !== null && exists(left.worktree) ? left : null;
  const branch = adopting?.branch ?? `agent/${slugOf(order.title)}-${qualified}`;
  const claimed = { row, ...(key === "" ? {} : { key }), branch, launchDir, worktree: adopting?.worktree ?? join(worktreesDir, `wt-${qualified}`),
    ...(adopting === null ? {} : { adopted: { from: adopting.from, dirty: adopting.dirty, unpushed: adopting.unpushed, replaces: adopting.replaces } }) };
  return { claimed, args: rowClaimArgs({ row, key, role, branch, adopting, qualified }) };
}

function rowClaimArgs({ row, key, role, branch, adopting, qualified }: { row: number; key: string; role: string; branch: string; adopting: KeptClaim | null; qualified: string; }): string[] {
  return ["claim", String(row), ...(key === "" ? [] : [`--tracker=${key}`]), `--session=${role}`, `--branch=${branch}`,
    `--worktree=${adopting?.worktree ?? `../wt-${qualified}`}`, ...(adopting === null ? [] : [`--adopt=${adopting.from}`])];
}

/**
 * A branch slug from a row title, or `row` when the title has no words in it.
 *
 * @param title the row's title, when it has one
 */
export function slugOf(title: string | undefined) {
  const words = String(title ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.slice(0, SLUG_WORDS).join("-").slice(0, SLUG_MAX_CHARS).replace(/-$/, "") || "row";
}

/**
 * The host's clone of the repository a tracker KEY names, or why there is none: `host.json`'s `clones` (#2969, {@link reviewCloneOf}), for a key
 * the project DECLARES. A key it does not declare is a refusal and never the primary's checkout, whose `origin` is the wrong repository's.
 *
 * @param key the tracker key whose clone is wanted
 */
export function keyedClone(key: string): { clone: string; } | { refusal: string; } {
  if (trackerRepositoryOf(key) === null) return { refusal: `the project declares no tracker with key \`${key}\`` };
  return reviewCloneOf(key);
}


/** A tree a release left behind, and whose it was -- what the respawn's claim adopts. */
export type KeptClaim = { worktree: string, branch: string, from: string, at: number, why: string, dirty: number, unpushed: number, replaces?: boolean };
