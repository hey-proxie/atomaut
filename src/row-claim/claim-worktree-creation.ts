/**
 * Makes the worktree a claim works in, or adopts one it names, and takes back what it made when the claim fails after its labels landed.
 */
import { existsSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ledgerPathFrom } from "../wake/seat-reset.ts";
import { readJsonObject, cloneOfKey } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import { recordRemoval } from "../worktree/worktree-removal.ts";
import { worktreeOwner } from "../worktree/worktree-owner.ts";
import { CALLER, defaultRun, defaultExec } from "./claim-runners-and-vocabulary.ts";
import type { Tracker } from "./claim-runners-and-vocabulary.types.ts";
import { worktreeCleanliness } from "./worktree-git-readings.ts";
import { declineRow, predecessorGonePath } from "./claim-release-and-decline.ts";
import { landedWritesOf } from "./claim-refusal-and-check-logs.ts";

/**
 * Refuses a claim given one of `--branch` and `--worktree`: `claim` creates the worktree from both, and recording one without the other is the half-claim a hand-written chain used to leave.
 * `--adopt` is refused without both, since it names the tree it claims in place.
 * @param given the claim's flags
 * @param given.branch the branch flag, when given
 * @param given.worktree the worktree flag, when given
 * @param given.adopt the adopt flag, when given
 */
export function worktreeFlagsReason({ branch, worktree, adopt }: { branch?: string; worktree?: string; adopt?: string; }): string | null {
  if (adopt !== undefined && !(branch && worktree)) {
    return "--adopt needs --branch and --worktree (#2470): it claims THAT tree, in place, on THAT branch.";
  }
  if (Boolean(branch) === Boolean(worktree)) return null;
  return "--branch and --worktree go together (#1432): `claim` creates the worktree at --worktree on the new branch "
    + "--branch, from origin/main. Give both, or neither for a row that changes no code.";
}

/**
 * Provisions a new worktree from the committed pnpm lockfile, because `git worktree add` makes a tree with no `node_modules` and a fresh worker's first command would fail. It answers the word the claim's line carries.
 * It never throws: the claim is already made and the row is the worker's, so a failed install is reported, where the worker's first command would otherwise fail with no word of why. `--ignore-scripts` keeps a claim from running a package's lifecycle scripts as a side effect.
 * @param tree the worktree to provision
 * @param given the install's tools
 * @param given.exec runs a command in a directory
 * @param given.exists whether a path exists
 * @returns `installed`, `install failed: …`, `not ready: …`, or `null` when nothing was needed
 */
export function installLockedDependencies(tree: string, { exec, exists }: { exec: typeof defaultExec; exists: (path: string) => boolean; }): string | null {
  if (!exists(join(tree, "pnpm-lock.yaml")) || exists(join(tree, "node_modules"))) return null;
  const failed = failedInstall(tree, exec);
  if (failed !== null) return failed;
  const reason = notReadyReason(tree, { exec, exists });
  return reason === null ? "installed" : `not ready: ${reason}`;
}

function failedInstall(tree: string, exec: typeof defaultExec): string | null {
  try {
    runFrozenInstall(tree, exec);
    return null;
  } catch (cause) {
    return `install failed: ${firstErrorLine(cause)}`;
  }
}

function runFrozenInstall(tree: string, exec: typeof defaultExec) {
  const { command, args } = pnpmCliInvocation(["install", "--frozen-lockfile", "--ignore-scripts"]);
  exec(command, args, { cwd: tree });
}

/**
 * The first line of a failure that says what went wrong: an error-looking line of stderr, stdout or the message, else the first line there is.
 * @param cause the error a failed command threw
 */
export function firstErrorLine(cause: unknown): string {
  const failed = cause as { stderr?: unknown; stdout?: unknown; message?: unknown; };
  const lines = [failed.stderr, failed.stdout, failed.message].flatMap((text) => String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  return (lines.find((line) => /\bERR(?:_|!|\b)|error/i.test(line)) ?? lines[0] ?? "no output").slice(0, 200);
}

/**
 * The readiness probe: what a worker's first command needs, which is `node_modules/.bin/rstest` and a trivial `node --test` file that runs in the tree. Node 24 strips types, so `tsx`, which is not a dependency, is not the probe.
 * The probe file lives in a scratch directory, never in the tree, so a claim leaves the worktree clean.
 * @param tree the worktree to probe
 * @param given the probe's tools
 * @param given.exec runs a command in a directory
 * @param given.exists whether a path exists
 * @returns what failed, or `null` when the tree is ready
 */
export function notReadyReason(tree: string, { exec, exists }: { exec: typeof defaultExec; exists: (path: string) => boolean; }): string | null {
  if (!exists(join(tree, "node_modules", ".bin", "rstest"))) return "node_modules/.bin/rstest is missing";
  return probeFailure(tree, exec);
}

function probeFailure(tree: string, exec: typeof defaultExec): string | null {
  const scratch = mkdtempSync(join(tmpdir(), "row-claim-probe-"));
  try {
    runProbe(scratch, tree, exec);
    return null;
  } catch (cause) {
    return `\`node --test\` did not run: ${firstErrorLine(cause)}`;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function runProbe(scratch: string, tree: string, exec: typeof defaultExec) {
  const probe = join(scratch, "ready.test.mjs");
  writeFileSync(probe, "import { test } from \"node:test\";\ntest(\"ready\", () => {});\n");
  exec(process.execPath, ["--test", probe], { cwd: tree });
}

type CreatedTree = { path: string; branch: string; caller: string; reason: string; };

/**
 * A keyed claim that threw after its tree was made is undone in the same call: its labels are taken back by the tool's own release, keeping the tree, and the tree is removed with the remover that does not ask the row's claim.
 * The error says which of the two happened. A step that cannot be undone is said, never dropped, so the caller reads the row before it retries.
 * @param cause the error the claim threw
 * @param given the claim's inputs
 * @param given.issueNumber the row
 * @param given.mySession the session that claimed it
 * @param given.branch the branch the tree is on
 * @param given.worktree the tree this call made
 * @param given.run the function that runs commands
 * @param given.tracker the tracker the row lives in
 * @param given.release the decline that takes the labels back
 * @param given.landed the writes so far, appended as they succeed
 * @param given.keepBranch whether the branch stays, because it was adopted with its commits
 */
export function takenBack(cause: unknown, { issueNumber, mySession, branch, worktree, run, tracker, release, landed, keepBranch }: TakenBack): Error {
  const written = landedWritesOf(cause);
  landed.push(...(written ?? []));
  const notes = written === null ? [] : [releaseNote({ issueNumber, mySession, run, tracker, release })];
  notes.push(undoCreatedWorktree({ branch, worktree, keepBranch }, run));
  landed.push(`UNDONE in the same call: ${notes.join("; ")}`);
  return new Error(`${(cause as Error).message} -- UNDONE IN THE SAME CALL: ${notes.join("; ")}`, { cause });
}

type TakenBack = {
  issueNumber: number; mySession: string; branch: string; worktree: string; run: typeof defaultRun; tracker: Tracker;
  release: typeof declineRow; landed: string[]; keepBranch: boolean;
};

type LabelRelease = Pick<TakenBack, "issueNumber" | "mySession" | "run" | "tracker" | "release">;

function releaseNote(given: LabelRelease): string {
  try {
    return releasedLabels(given);
  } catch (releaseCause) {
    return `the row's labels in ${given.tracker.repo} could NOT be taken back: ${(releaseCause as Error).message}`;
  }
}

function releasedLabels({ issueNumber, mySession, run, tracker, release }: LabelRelease): string {
  const released = release(issueNumber, mySession, { run, tracker, keepWorktree: true });
  return released.declined
    ? `the row's labels in ${tracker.repo} were taken back (released as ${mySession})`
    : `the row's labels in ${tracker.repo} could NOT be taken back: ${released.reason}`;
}

/**
 * A claim that did not win leaves nothing behind: the worktree and branch this call created a moment ago are removed. A removal that fails is said, never swallowed.
 * This is the one remover that does not ask the row's claim, because the claim was lost, so the row carries the winner's session label by construction; what makes it safe is that `worktreeTargetReason` refused an existing path before this call made the tree. It still writes its line, which is how a later reader tells this remover from a prune.
 * An adopted branch is the row's own work with commits no remote may hold, so removing the tree keeps the branch, which `-D` would lose.
 * @param given the tree this call created
 * @param given.branch the branch it was created on
 * @param given.worktree the path it was created at
 * @param given.keepBranch whether the branch stays, because it was adopted with its commits
 * @param run the function that runs commands
 * @param record writes the removal log line
 * @returns what happened, said in words
 */
export function undoCreatedWorktree({ branch, worktree, keepBranch = false }: { branch: string; worktree: string; keepBranch?: boolean; }, run: typeof defaultRun, record = recordRemoval): string {
  const line = { path: worktree, branch, caller: CALLER, reason: "the claim did not win; removing the tree this call created" };
  try {
    return removeCreatedTree(line, { keepBranch, run, record });
  } catch (cause) {
    return `the worktree ${worktree} and branch ${branch} it had just created could NOT be removed: `
      + `${(cause as Error).message}`;
  }
}

function removeCreatedTree(line: CreatedTree, { keepBranch, run, record }: { keepBranch: boolean; run: typeof defaultRun; record: typeof recordRemoval; }): string {
  const { path: worktree, branch } = line;
  record({ ...line, event: "removing" });
  run("git", ["worktree", "remove", "--force", worktree]);
  record({ ...line, event: "removed" });
  if (keepBranch) return `the worktree ${worktree} it had just checked out was removed, and branch ${branch} was KEPT: it is this row's own work`;
  run("git", ["branch", "-D", branch]);
  return `the worktree ${worktree} and branch ${branch} it had just created were removed`;
}

/**
 * a11ign/a11ign#4737: WHERE A KEYED CLAIM'S WORKTREE IS MADE FROM -- `host.json`'s `clones.<key>` (#2969; the spawner's `cloneOf` reads the same), or why there
 * is none. `null` for the first tracker (the process's own checkout, as it always was) and for a claim that creates no tree. A key with no clone is a
 * REFUSAL BEFORE ANY WRITE and never the primary's checkout, whose `origin` is the first tracker's repository.
 * @param key @param {{ branch?: string, worktree?: string }} flags
 * @param [deps]
 * @param deps.branch the string
 * @param deps.worktree the string
 * @returns
 */
export function claimCloneFor(key: string, { branch, worktree }: { branch?: string; worktree?: string; }, { cloneOf = cloneOfKey }: { cloneOf?: typeof cloneOfKey; } = {}): { clone: string; } | { refusal: string; } | null {
  if (key === "" || !branch || !worktree) return null;
  const found = cloneOf(key);
  if ("refusal" in found) {
    return { refusal: `a claim in tracker \`${key}\` creates its worktree from that repository's clone, and ${found.refusal}; `
      + "the process's own checkout is not defaulted to, because its `origin` is another repository's. Nothing was written." };
  }
  return { clone: found.clone };
}

/**
 * The `--adopt=` value of the CLI, resolving the implicit case. Nobody types `--adopt=<name>` naming themselves: a same-session respawn just runs the ordinary claim command. Resolved once, here, so both the claim and the printed line (`claimLineFor`) agree on what actually happened.
 * @param mode the CLI's mode: `dispatch` or `claim`
 * @param mySession the session the adoption is for
 * @param given the flags the command was given
 * @param given.adoptFlag the value of `--adopt=`, when one was given
 * @param given.branch the branch flag, when one was given
 * @param given.worktree the worktree flag, when one was given
 * @returns the session that adopts the row, or `undefined`
 */
export function adoptFor(mode: "dispatch" | "claim", mySession: string, { adoptFlag, branch, worktree }: { adoptFlag?: string; branch?: string; worktree?: string; }): string | undefined {
  if (adoptFlag !== undefined) return adoptFlag;
  if (mode !== "claim" || !branch || !worktree) return undefined;
  return implicitAdoptSession({ worktree, mySession, exists: existsSync, owner: worktreeOwner, predecessorGone: predecessorGoneReading,
    clean: (tree) => worktreeCleanliness({ worktree: tree, branch }).clean });
}

/**
 * The adoption a claim may make inside a tree it did not create, in the implicit case with no `--adopt` flag: the tree must be stamped to this session, and that session's predecessor must be independently confirmed gone, or the tree must be demonstrably clean ({@link worktreeCleanliness}). Otherwise this answers `undefined`, and `worktreeTargetReason` refuses as it always has.
 * A reading that says the predecessor is alive outranks "the tree looks clean". A demonstrably clean tree holds nothing an adoption could lose, so it needs no record that the predecessor is gone: that record proves that nothing is still working in it. Adopting removes nothing, so it cannot lose a gitignored file either.
 * @param given the claim's inputs
 * @param given.worktree the tree
 * @param given.mySession the session asking
 * @param given.exists whether a path exists
 * @param given.owner the session stamped on a worktree, when one is
 * @param given.predecessorGone whether the predecessor is confirmed gone, or `null` when that cannot be told
 * @param given.clean whether the tree is demonstrably clean; defaults to "not clean", so a caller that supplies none behaves as before
 * @returns the session that adopts the tree, or `undefined`
 */
export function implicitAdoptSession({ worktree, mySession, exists, owner, predecessorGone, clean = () => false }: {
        worktree: string; mySession: string; exists: (path: string) => boolean;
        owner: (worktree: string) => string | null; predecessorGone: (session: string) => boolean | null;
        clean?: (worktree: string) => boolean;
    }): string | undefined {
  if (!exists(worktree)) return undefined;
  if (owner(worktree) !== mySession) return undefined;
  const gone = predecessorGone(mySession);
  if (gone === true) return mySession;
  if (gone === false) return undefined;
  return clean(worktree) ? mySession : undefined;
}

/**
 * The real answer `adoptFor` gives `implicitAdoptSession` in production. `true` only when a decline carrying an explicit `--predecessor-gone` assertion recorded this exact session as gone ({@link recordPredecessorGone}). `null` ("cannot tell") for everything else: the ledger can attest "declared gone" or "nothing recorded", never "still alive", so it cannot manufacture the `false` a live predecessor would need.
 * @param session the session whose predecessor is asked about
 * @param given the ledger to read
 * @param given.ledgerPath the ledger file, found from the command line by default
 * @returns whether the predecessor is gone, or `null` when that cannot be told
 */
export function predecessorGoneReading(session: string, { ledgerPath = ledgerPathFrom(process.argv) }: { ledgerPath?: string; } = {}): boolean | null {
  return readJsonObject(predecessorGonePath(ledgerPath))[session] ? true : null;
}
