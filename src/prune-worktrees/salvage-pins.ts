/**
 * The salvage of a dirty tree (#4620): its work is pinned under `refs/salvage/`, each pin is read back, and the pinned edits are discarded only once every pin reads back.
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { Recovery } from "./prune-types.ts";
import type { PinnedRef, WorktreeGit } from "./worktree-git.ts";

/**
 * #4620: WHERE A DIRTY TREE'S WORK IS PINNED BEFORE THE TREE IS REMOVED, and the one place this tool writes a ref. `refs/salvage/*` is
 * never pruned by this tool (nor read as a branch by anything here): the ref is the work, and a person decides when it goes.
 */
export const SALVAGE_REF_PREFIX = "refs/salvage/";

/**
 * #4620: THE SALVAGE. Pins what the tree holds that no branch does, READS EACH REF BACK, and only then reports the refs the caller
 * may remove the tree on. A DETACHED head is pinned first (`<name>-<hash>-head-<epoch>`); tracked edits are `git stash create`d (tracked
 * only: no `-u`, so an untracked pile is never swept in) and pinned as `<name>-<hash>-<epoch>`, where `<hash>` is `salvageTreeKey`'s
 * digits of the path. Nothing here moves the working tree, the index or any existing ref.
 *
 * IDEMPOTENT, because the prune is hourly and git has guards of its own: a tree salvaged, then refused by `git worktree remove`
 * (a lock, a submodule) is looked at again an hour later, and writing a second ref for work already pinned would leave 24 a day.
 * An existing ref for the same tree whose commit has the SAME tree object and the same first parent is the same work and is reused.
 *
 * git stash create runs before any ref is written, so a tree it refuses leaves no pin for the next hour to find.
 *
 * @param worktreePath the tree whose work is pinned
 * @param deps the recovery read, git and the clock
 * @param deps.recovery what the recovery read found
 * @param deps.git git, on the repository the refs are written in
 * @param deps.now the time the refs are named with, in milliseconds
 *
 * @returns the refs and the commit holding the edits (the one the tree is
 *   then held to, see `discardPinnedEdits`), or why none could be trusted -- the tree then stands, DIRTY
 */
export function salvageTracked(worktreePath: string, { recovery, git, now }: { recovery: Recovery; git: WorktreeGit; now: number; }): { refs: string[]; edits: string; } | { reason: string; } {
  try {
    return pinSalvage({ worktreePath, recovery, git, ...namedFor(worktreePath, now) });
  } catch (cause) {
    const holds = recovery.intentToAdd.length > 0 ? `${intentToAddNote(recovery.intentToAdd)}; ` : "";
    return { reason: `${holds}its work could not be pinned under ${SALVAGE_REF_PREFIX} and read back (${failureDetail(cause)})` };
  }
}

type SalvageRequest = { worktreePath: string; recovery: Recovery; git: WorktreeGit; epoch: number; name: string; mine: RegExp; };

/**
 * Pins the commit a detached tree was at, under the name `salvageTracked` gives a detached head, and reads it back. The folder is not asked: this is for a registration whose folder is gone.
 *
 * @param worktreePath the tree the registration names
 * @param head the commit it was at
 * @param deps git and the clock
 * @param deps.git git, on the repository the ref is written in
 * @param deps.now the time the ref is named with, in milliseconds
 * @returns the ref, or why it could not be trusted
 */
export function pinDetachedHead(worktreePath: string, head: string, { git, now }: { git: WorktreeGit; now: number; }): { ref: string; } | { reason: string; } {
  const named = namedFor(worktreePath, now);
  try {
    return { ref: headPinOf({ ...named, git }, listSalvageRefs({ ...named, git }), head) };
  } catch (cause) {
    return { reason: `its commit could not be pinned under ${SALVAGE_REF_PREFIX} and read back (${failureDetail(cause)})` };
  }
}

/**
 * Pins what the index of a registration stages and no commit holds, under the name `salvageTracked` gives tracked edits, and reads it back.
 *
 * @param worktreePath the tree the registration names
 * @param head the commit it was at
 * @param deps git and the clock
 * @param deps.git git, on the repository the ref is written in
 * @param deps.now the time the ref is named with, in milliseconds
 * @returns the ref, `null` when nothing is staged, or why it could not be trusted
 */
export function pinStagedIndex(worktreePath: string, head: string, { git, now }: { git: WorktreeGit; now: number; }): { ref: string | null; } | { reason: string; } {
  try {
    const staged = git.indexCommit(worktreePath, head);
    return { ref: staged === "" ? null : editsPinOf({ ...namedFor(worktreePath, now), git }, staged, head) };
  } catch (cause) {
    return { reason: `what it has staged could not be pinned under ${SALVAGE_REF_PREFIX} and read back (${failureDetail(cause)})` };
  }
}

/** The ref already holding the tree of `commit` on `head`, or a new one at `commit`, named as `named` says. */
function editsPinOf(named: Pick<SalvageRequest, "git" | "name" | "mine" | "epoch">, commit: string, head: string): string {
  const same = sameTreeOf(named.git, listSalvageRefs(named), { commit, head });
  return same !== undefined ? same.ref : pinRef({ ref: `${SALVAGE_REF_PREFIX}${named.name}-${named.epoch}`, sha: commit, git: named.git });
}

/** What the salvage refs of the tree at `worktreePath` are named with: its key, the time `now`, and the pattern that finds its own. */
function namedFor(worktreePath: string, now: number): { epoch: number; name: string; mine: RegExp; } {
  const name = salvageTreeKey(worktreePath);
  return { epoch: Math.floor(now / 1000), name, mine: new RegExp(`^${SALVAGE_REF_PREFIX}${name.replace(/[.]/g, "\\.")}-(head-)?\\d+$`) };
}

function pinSalvage(request: SalvageRequest): { refs: string[]; edits: string; } | { reason: string; } {
  const { worktreePath, recovery, git } = request;
  const listed = listSalvageRefs(request);
  const created = git.stashCreate(worktreePath);
  const unpinnable = unpinnableReason(recovery, created);
  if (unpinnable !== null) return { reason: unpinnable };
  const refs: string[] = [];
  if (recovery.branch === null) refs.push(headPinOf(request, listed, recovery.head));
  const same = sameTreeOf(git, listed, { commit: created, head: recovery.head });
  refs.push(same !== undefined ? same.ref : pinRef({ ref: `${SALVAGE_REF_PREFIX}${request.name}-${request.epoch}`, sha: created, git }));
  return { refs, edits: same !== undefined ? git.commitOfRef(same.ref) : created };
}

function listSalvageRefs({ name, mine, git }: Pick<SalvageRequest, "name" | "mine" | "git">): PinnedRef[] {
  return git.refsMatching(`${SALVAGE_REF_PREFIX}${name}-*`).filter(({ ref }) => mine.test(ref));
}

function unpinnableReason(recovery: Recovery, created: string): string | null {
  if (recovery.intentToAdd.length > 0) return `${intentToAddNote(recovery.intentToAdd)}, which cannot be pinned, so the tree is refused`;
  if (created === "") return "`git stash create` printed no commit for a tree that reads as carrying tracked changes, so there is nothing to read back";
  return null;
}

function headPinOf({ git, name, epoch }: Pick<SalvageRequest, "git" | "name" | "epoch">, listed: PinnedRef[], head: string): string {
  const pinned = listed.find(({ ref, commit }) => /-head-\d+$/.test(ref) && commit === head);
  return pinned !== undefined ? pinned.ref : pinRef({ ref: `${SALVAGE_REF_PREFIX}${name}-head-${epoch}`, sha: head, git });
}

function sameTreeOf(git: WorktreeGit, listed: PinnedRef[], { commit, head }: { commit: string; head: string; }): PinnedRef | undefined {
  const wanted = git.treeOf(commit);
  return listed.find(({ ref, tree, parent }) => !/-head-\d+$/.test(ref) && tree === wanted && parent === head);
}

/**
 * Creates `ref` at `sha` (refusing to move one that exists) and reads it back; THROWS unless it reads back as `sha`.
 *
 * @param request the ref to create, and what it is created in
 * @param request.ref the ref to create
 * @param request.sha the commit the ref must point at
 * @param request.git git
 */
function pinRef({ ref, sha, git }: { ref: string; sha: string; git: WorktreeGit; }): string {
  git.createRef(ref, sha);
  const back = git.commitOfRef(ref);
  if (back !== sha) throw new Error(`${ref} reads back as ${back === "" ? "nothing" : back}, not ${sha}`);
  return ref;
}

/**
 * #4620: WHAT A FAILED GIT COMMAND SAYS, FOR THE LINE THAT NAMES IT. `execFileSync` puts git's own words in `stderr` and only the
 * command line in `message`, so the message alone said "Command failed: git ... stash create" and not the cause. The first 200
 * characters, on one line, so a reader of the report can name the cause without the journal.
 *
 * @param cause the error the failed command threw
 */
function failureDetail(cause: unknown): string {
  const stderr = (cause as { stderr?: unknown }).stderr;
  const said = typeof stderr === "string" ? stderr : Buffer.isBuffer(stderr) ? stderr.toString("utf8") : "";
  const words = said.trim() !== "" ? said : cause instanceof Error ? cause.message : String(cause);
  return words.replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * #4620: THE REF COMPONENT THAT NAMES ONE TREE. A directory name is shared (`a/tree`, `b/tree`, the `tree` and `project` under
 * every session's scratchpad), and one run's epoch is shared by every tree it salvages, so the name alone gave two trees one ref.
 * Eight hex digits of the absolute path tell them apart; the name stays first so a reader of `refs/salvage/` still sees which tree.
 *
 * @param worktreePath the tree's absolute path
 */
function salvageTreeKey(worktreePath: string): string {
  return `${salvageTreeName(worktreePath)}-${createHash("sha256").update(worktreePath).digest("hex").slice(0, 8)}`;
}

/**
 * A tree's directory name as one ref component: what git allows, nothing it could mistake for a range, a lock or a hidden name.
 *
 * @param worktreePath the tree's absolute path
 */
function salvageTreeName(worktreePath: string): string {
  const name = basename(worktreePath).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[.-]+/, "");
  return name === "" ? "tree" : name;
}

/**
 * #825: THE INTENT-TO-ADD ENTRIES A TREE HOLDS, NAMED FOR A READER: the count, and the first three paths with the rest counted. `git add -N`
 * records a path in the index with no content, which `git stash create` refuses (`not uptodate. Cannot merge.`), so such a tree is refused
 * and the reason names the entries rather than git's first one alone.
 *
 * @param paths the paths the tree holds with intent to add
 */
function intentToAddNote(paths: string[]): string {
  const shown = paths.slice(0, 3).join(", ");
  const more = paths.length > 3 ? ` and ${paths.length - 3} more` : "";
  return `it holds ${paths.length} intent-to-add ${paths.length === 1 ? "entry" : "entries"} (${shown}${more})`;
}

/**
 * #4620: MAKE THE TREE CLEAN BY DISCARDING EXACTLY WHAT IS PINNED, so `git worktree remove` -- WITHOUT `--force`, which the row
 * forbids and which stays the last guard -- has nothing of the tree's to refuse. Git refuses any tree with a modified tracked file
 * (measured: `contains modified or untracked files, use --force to delete it`), so a salvage that stopped at the ref could never
 * be followed by a removal. THE ORDER IS THE SAFETY: this runs only after `salvageTracked` read every ref back, and it first asks
 * git whether the working tree still EQUALS the pinned commit (`diff --quiet <commit>`: tracked paths only, staged and unstaged
 * alike), so an edit made after the salvage is a refusal rather than a discard. Untracked paths are not touched by `reset --hard`.
 *
 * @param worktreePath the tree whose edits are discarded
 * @param edits the commit `salvageTracked` pinned
 * @param git what compares the tree with the commit and resets it
 */
export function discardPinnedEdits(worktreePath: string, edits: string, git: WorktreeGit) {
  requireEditsUnchanged(worktreePath, edits, git);
  git.resetToHead(worktreePath);
}

function requireEditsUnchanged(worktreePath: string, edits: string, git: WorktreeGit): void {
  if (!git.equalsCommit(worktreePath, edits)) {
    throw new Error(`the tree changed since its tracked edits were pinned at ${edits.slice(0, 12)}, so they are not all in a ref`);
  }
}
