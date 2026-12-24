/**
 * The runners every claim step spawns (git and the code host CLI), and the labels, record words and limits that the claim reads and writes.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";

/** What the worktree-removal log names as the asker for this file's two removers. */
export const CALLER = "row-claim.ts";

/** `decline --answer=<session>` adds `answer:<session>`, the label `waiting-condition.ts` reads as "that session owes an answer". */
export const ANSWER_LABEL_PREFIX = ANSWER_PREFIX;

/** A claim records the branch it works on, so a portable row can be told from a held one before anyone offers to take it. */
export const BRANCH_LABEL_PREFIX = "branch:";

/** Recording the path lets releasing the claim remove that directory automatically, because only the releasing session knows it is done with it. */
export const WORKTREE_LABEL_PREFIX = "worktree:";

/**
 * The claim record is a comment, not a label: GitHub caps a label name at 50 characters, and a worktree path does not fit.
 * A comment is append-only, so two writers cannot clobber each other, which a rewritten row body could let them do.
 */
export const CLAIM_RECORD_BRANCH = "Claimed-branch:";

export const CLAIM_RECORD_WORKTREE = "Claimed-worktree:";

/** A claim that names no git object, such as a host act or a hand-claim, is still a claim: the stall check reads it by the clock and never releases it. */
export const CLAIM_RECORD_NOTHING = "Claimed-nothing:";

export const NOTHING_REASON = "the claim named no branch and no worktree";

export type IssueClaim = { number: number, title: string, labels: string[], state?: "OPEN" | "CLOSED" };

/** What a claim or a dispatch answers: a claim whose board Status could not follow says why, and a refusal names its reason. */
export type ClaimOutcome =
  | { claimed: true; statusMoved: true; }
  | { claimed: true; statusMoved: false; notOnBoard: boolean; statusReason: string; }
  | { claimed: false; reason: string; };

/**
 * Every spawn scrubs the `GIT_*` variables, because `git worktree remove` destroys a directory and an inherited `GIT_DIR` once redirected a spawned call onto the wrong repository.
 * @param cmd the program to run
 * @param args its argument list
 */
export const defaultRun: (cmd: string, args: string[]) => string = (cmd, args): string => {
  assertNoLeakInArgv(cmd, args);
  return execFileSync(cmd, args, { encoding: "utf8", env: sandboxGitEnv() });
};

/** The leak guard judges the argument list of this command and no other: the tracker's CLI, which the code host starts. */
export const CODE_HOST_COMMAND = "gh";

/**
 * Every GitHub call of a claim is a named operation of the code host's rows, and this is the run the claim hands each.
 * @param args the argument list of one `gh` call
 */
export const claimGh: RowsRun = (args) => {
  assertNoLeakInArgv(CODE_HOST_COMMAND, args);
  return rows().ownRunWithin(CLAIM_CALL_MS, { withoutGitEnv: true })(args);
};

/**
 * The longest a claim waits for one `gh` call. Ten minutes is the bound the claim's batch and the gate's slowest call already allow; a call that never returns becomes a refusal.
 */
export const CLAIM_CALL_MS = 600_000;

/**
 * The empty key is the primary project's first tracker, so every name, ledger line and label that exists today keeps its meaning.
 * A write to another tracker goes to that tracker's repository, never the first's same-numbered issue.
 * `board` is optional: a tracker with no board has a card nobody may move, and `moveProjectStatus` says so rather than moving the first tracker's card.
 */
export type Tracker = { key: string, repo: string, board?: { owner: string, number: number } };

/** Where a decline's "predecessor confirmed gone" attestations live, beside the wake ledger, one entry per session. */
export const PREDECESSOR_GONE_FILE = "declined-predecessors";

/**
 * The cap leaves room for three claims above the count it was set from.
 * Only the prune brings the count down, since a claim never removes a worktree to make room for itself.
 */
export const WORKTREE_CAP = 100;

/**
 * A command run in a directory, which `defaultRun` cannot be, since it takes no `cwd`; a `git -C` is not an install.
 * @param cmd the program to run
 * @param args its argument list
 * @param where where the command runs
 * @param where.cwd the directory it runs in
 */
export const defaultExec: (cmd: string, args: string[], where: { cwd: string; }) => string = (cmd, args, { cwd }): string =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: 10 * 60 * 1000 });
