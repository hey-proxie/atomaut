/**
 * Sends a create or an edit through `gh`, holds it when GitHub rate-limits it, and labels and arms the pull request that was made.
 */
import { EXIT_NOTHING_SENT, EXIT_LANDED_THEN_FAILED, EXIT_QUEUED } from "./exit-codes.ts";
import { messageOf, flagAfter } from "./invocation-args.ts";
import { defaultGit } from "./git-and-row-reads.ts";
import { isOwnerSession } from "./tree-and-author-refusals.ts";
import { ownerOfTree } from "./pr-owner.ts";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import { attachFollowUps } from "../gh-ledger/retry-queue.ts";

/** What a session label made by pr-open says it is for. */
const SESSION_LABEL_DESCRIPTION = "The session that owns the pull request (pr:open)";

/** `err` returns nothing, so a caller collecting lines cannot accidentally satisfy it with a length.
 * @param line the text to write to stderr
 */
export const writeErr = (line: string) => {
  process.stderr.write(line);
};

export const PR_OPEN_ENV = "A11Y_PR_OPEN";
/**
 * `plugins/github/wrapper/gh` refuses `gh pr create` unless this variable is set (#4397), so the one create that may pass is this tool's. It is set on the `gh`
 * child alone: the row's Acceptance command runs from `process.env`, which never carries it.
 * @param args the arguments of the `gh` call
 */
export const defaultGh = (args: string[]) => {
  rmSync(QUEUED_TO, { force: true });
  rows().runnerWith({ inherit: true, env: { [PR_OPEN_ENV]: "1", A11Y_GH_QUEUED_TO: QUEUED_TO } })(args);
};
/** (#4898) WHERE `plugins/github/wrapper/gh` LEAVES THE QUEUE ENTRY IT HELD: `<queue dir> TAB <id> TAB <reset epoch>`, written only for a call it queued. */
const QUEUED_TO = join(tmpdir(), `pr-open-queued-${process.pid}`);

/**
 * The spawn, with its deps injected so the failure path has a test. `head` and `branch` are read only
 * when something has already gone wrong, so the happy path pays nothing for them.
 * `arm` false (a ticket-mode run, which never merges) sends the create and nothing after it: no arm, and no label where `owner` names none.
 * A failure after the create has landed is a partial success with its own code, not a nothing-sent refusal.
 * The git reads fall back to a placeholder, because a failing git would otherwise replace gh's own cause with a raw throw.
 * The branch is read once, after the create, so the arm and the label name the same branch even if the checkout moves.
 * The CI-pending line is printed last, only for a create that landed and was armed, so it is still on screen when the turn ends.
 * armAfterCreate returns a whole gh argv, so run takes it as given, not sliced.
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param [deps]
 * @param deps.run the function
 * @param deps.git the function
 * @param deps.err the function
 * @param deps.owner the function
 * @param deps.labelExists the function
 * @param deps.queued the function
 * @param deps.attach the attach
 * @param deps.arm the boolean
 * @returns the exit code: 0, EXIT_NOTHING_SENT, or EXIT_LANDED_THEN_FAILED
 */
export function sendToGitHub(mode: string, rest: string[], { run = defaultGh, git = defaultGit, err = writeErr, owner = ownerOfTree, labelExists, queued = readQueuedEntry, attach = attachFollowUps, arm = true }: SendDeps = {}): number {
  const { fact, head, eightCharHead, branch } = treeReads(mode, git);
  const failure = attemptOr(() => run(rows().pullWriteArguments(mode, rest)),
    (error) => sendFailure({ mode, rest, error, fact, head, branch, owner, labelExists, queued, attach, arm, err }));
  if (failure !== null) return failure;
  const landed = runArmSteps(mode, rest, { run, err, arm, branch, fact, head });
  if (landed !== null) return landed;
  labelCreatedPr(mode, rest, { run, err, owner: owner(), labelExists, branch: branch() });
  if (mode === "create") err(ciPendingLine({ head: eightCharHead() }));
  return 0;
}

/** The seams of a create and its send: the runner, the git reader, the output, the owner, the label reader, the hold's reader and attacher, and whether it arms. */
type SendDeps = {
      run?: (args: string[]) => void; git?: (args: string[]) => string;
      err?: (line: string) => void; owner?: () => string | null; labelExists?: (name: string, repo?: string) => boolean;
      queued?: () => { dir: string; id: string; resetAt: number; } | null; attach?: typeof attachFollowUps; arm?: boolean;
  };

function treeReads(mode: string, git: (args: string[]) => string) {
  const fact = (args: string[], fallback: string): string => gitOr(git, args, fallback);
  return {
    fact,
    head: () => fact(["rev-parse", "--short", "HEAD"], "(unknown)"),
    eightCharHead: () => fact(["rev-parse", "--short=8", "HEAD"], "(unknown)"),
    branch: branchReader(mode, fact),
  };
}

function gitOr(git: (args: string[]) => string, args: string[], fallback: string): string {
  try {
    return git(args) || fallback;
  } catch {
    return fallback;
  }
}

function branchReader(mode: string, fact: (args: string[], fallback: string) => string): () => string | null {
  let branchRead: { value: string | null } | null = null;
  return () => {
    if (mode !== "create") return null;
    if (branchRead === null) {
      const name = fact(["rev-parse", "--abbrev-ref", "HEAD"], "");
      branchRead = { value: name === "" || name === "HEAD" ? null : name };
    }
    return branchRead.value;
  };
}

/** Runs `attempt`; when it throws, returns what `onThrow` makes of the error, and null when it did not throw. */
function attemptOr(attempt: () => void, onThrow: (error: unknown) => number): number | null {
  try {
    attempt();
    return null;
  } catch (error) {
    return onThrow(error);
  }
}

function runArmSteps(mode: string, rest: string[], { run, err, arm, branch, fact, head }: {
    run: (args: string[]) => void; err: (line: string) => void; arm: boolean; branch: () => string | null;
    fact: (args: string[], fallback: string) => string; head: () => string;
  }): number | null {
  for (const args of arm ? armAfterCreate(mode, rest, branch()) : []) {
    const landed = attemptOr(() => run(args), (error) => landedFailure({ mode, branch: branchName(fact), head: head(), step: args, message: messageOf(error), err }));
    if (landed !== null) return landed;
  }
  return null;
}

function landedFailure({ mode, branch, head, step, message, err }: { mode: string; branch: string; head: string; step: string[]; message: string; err: (line: string) => void; }): number {
  err(`${landedThenFailedLine({ mode, branch, head, step, message })}\n`);
  return EXIT_LANDED_THEN_FAILED;
}

/** The refused create's seams: the create's mode and args, the throw, the tree's reads, and the seams the hold's steps ask. */
type SendFailureDeps = {
  mode: string; rest: string[]; error: unknown; fact: (args: string[], fallback: string) => string; head: () => string;
  branch: () => string | null; owner: () => string | null; labelExists?: (name: string, repo?: string) => boolean;
  queued: () => { dir: string; id: string; resetAt: number; } | null; attach: typeof attachFollowUps; arm: boolean; err: (line: string) => void;
};

/**
 * The line a create `gh` refused gets, and its exit code: the hold's, when the queue holds it (EXIT_QUEUED), and the
 * failure's for every other throw.
 * @param deps the create's mode and args, the throw, the tree's reads, and the seams the hold's steps ask
 */
function sendFailure(deps: SendFailureDeps): number {
  if ((deps.error as { status?: number })?.status === EXIT_QUEUED) return heldInQueue({ mode: deps.mode, rest: deps.rest, arm: deps.arm, branch: deps.branch, owner: deps.owner, labelExists: deps.labelExists, queued: deps.queued, attach: deps.attach, fact: deps.fact, head: deps.head, err: deps.err });
  deps.err(`${sendFailureLine({ mode: deps.mode, branch: branchName(deps.fact), head: deps.head(), message: messageOf(deps.error) })}\n`);
  return EXIT_NOTHING_SENT;
}

/** The queue hold's seams: the create's mode and args, the hold's seams, and the tree's reads. */
type HeldInQueueDeps = {
  mode: string; rest: string[]; arm: boolean; branch: () => string | null; owner: () => string | null;
  labelExists?: (name: string, repo?: string) => boolean; queued: () => { dir: string; id: string; resetAt: number; } | null;
  attach: typeof attachFollowUps; fact: (args: string[], fallback: string) => string; head: () => string; err: (line: string) => void;
};

/**
 * The line and exit code for a create `gh` held in the queue: the hold's steps, the entry the queue read -- read once,
 * because reading it consumes the file the wrapper left -- and EXIT_QUEUED.
 * @param deps the create's mode and args, the hold's seams, and the tree's reads
 */
function heldInQueue(deps: HeldInQueueDeps): number {
  const steps = deps.mode === "create" ? [...(deps.arm ? armAfterCreate(deps.mode, deps.rest, deps.branch()) : []), ...labelStepsAfterCreate(deps.mode, deps.rest, { owner: deps.owner(), labelExists: deps.labelExists, branch: deps.branch() })] : [];
  const entry = deps.queued();
  deps.err(heldLine({ mode: deps.mode, branch: branchName(deps.fact), head: deps.head(), entry, attached: attachSteps(steps, { entry, attach: deps.attach }), arm: deps.arm }));
  return EXIT_QUEUED;
}

/**
 * #909: A PR THIS WRAPPER OPENS READY IS ARMED AT CREATION, BY THE WRAPPER. Pure: the extra `gh` argv to run
 * after `gh pr create`, or none. #4968: READY IS THE DEFAULT FOR EVERY PR, product or docs-and-tests. A product PR
 * used to open as a draft (#912) and wait for someone to mark it ready, because `auto-arm.yml` ignores drafts and
 * does not fire on a review: 0-8 minutes usually, 117 minutes at worst, and a worker turn each time. The merge
 * queue's `require_last_push_approval` now makes an approval cover the latest push, so the draft no longer stands
 * in for that rule. This wrapper never adds `--draft`; a create without it is armed here. Merge commits only, the
 * org's rule. `--draft` anywhere in the args means "not now" and is never armed; `edit` never arms.
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param branch the tree's own branch, which the create was made from
 */
export function armAfterCreate(mode: string, rest: string[], branch: string | null = null): string[][] {
  if (mode !== "create" || rest.includes("--draft")) return [];
  return rows().armArgumentsAfterCreate({ rest, branch });
}

/**
 * The branch, or `detached at <sha>` when there is none. `git rev-parse --abbrev-ref HEAD` returns the
 * literal string `HEAD` on a detached checkout, so the line named a branch that does not exist and told
 * the reader to retry from it. **`gh pr create` fails on a detached HEAD by construction**, so the one
 * shape where this message is guaranteed to be read is the shape where that field was wrong.
 * @param fact reads one git fact, with its fallback when git fails
 */
function branchName(fact: (args: string[], fallback: string) => string) {
  const name = fact(["rev-parse", "--abbrev-ref", "HEAD"], "(unknown)");
  return name === "HEAD" ? `detached at ${fact(["rev-parse", "--short", "HEAD"], "(unknown)")}` : name;
}

/**
 * #2929: SAID AT THE MOMENT OF OPENING, because that is the only place every author is certain to be reading. A recap
 * ended "PR #2925 is open with its test passing" while `acceptance / run` and `gate` were red on that head: the author
 * had run a subset locally and the claim "passing" was that subset wearing CI's name. The author's turn cannot be held
 * open to wait for the checks, so the wording is fixed here, before the turn ends. It carries no judgment and changes
 * no exit code.
 * @param at the short head that was opened
 * @param at.head the string
 */
export function ciPendingLine({ head }: { head: string; }): string {
  return `pr-open: opened \`${head}\` -- CI has NOT run on it. If a check goes red the gate wakes you with the result; `
    + `until then your recap must say \`opened, CI pending on ${head}\` and never "passing" until the checks on that head `
    + `are green. A local run of a subset (a test file, \`test:changed\`) is reported as that subset, not as passing.\n`;
}

/**
 * #1479: THE WRITE LANDED AND THE STEP AFTER IT FAILED, said as a partial success. `gh pr create` had already
 * made the PR when the arm threw, and the throw escaped `main`, so Node exited 1: the code this script sets
 * when NOTHING was sent. A caller reading 1 retries the create against a PR that exists. So the line names
 * the branch whose PR exists and the one step to re-run, never the whole command.
 * @param deps the create's mode, the branch and head, the step that failed, and its message
 * @param deps.mode `create` or `edit`
 * @param deps.branch the branch the PR is for
 * @param deps.head the commit it was opened at
 * @param deps.step the `gh` arguments of the step that failed
 * @param deps.message the error's message
 */
function landedThenFailedLine({ mode, branch, head, step, message }: { mode: string; branch: string; head: string; step: string[]; message: string; }) {
  const command = `gh ${step.join(" ")}`;
  return `pr-open: \`gh pr ${mode}\` LANDED -- the PR for \`${branch}\` at \`${head}\` exists -- but the step after `
    + `it, \`${command}\`, FAILED. Do not re-run pr-open, which would send the ${mode} again; run only `
    + `\`${command}\` once the cause below is gone.\n  ${message.split("\n")[0]}`;
}

/**
 * The line a held call ends the turn with. It says WHAT is true (nothing was sent, the gate makes it, and when), WHAT NOT TO DO (rerun it,
 * ask a human), and, when the follow-ups could not travel with it, the one thing a person must still do.
 * @param deps the held call's mode, branch and head, its queue entry, the follow-ups that did not travel, and whether an arm was held
 * @param deps.mode `create` or `edit`
 * @param deps.branch the branch the call is for
 * @param deps.head the commit it was opened at
 * @param deps.entry the queue entry the call was held as, or null
 * @param deps.attached what went wrong attaching the follow-ups, or null
 * @param deps.arm whether the arm is held with it
 */
function heldLine({ mode, branch, head, entry, attached, arm }: { mode: string; branch: string; head: string; entry: { id: string; resetAt: number; } | null; attached: string | null; arm: boolean; }): string {
  const where = branch.startsWith("detached at ") ? `Detached at \`${head}\`` : `Branch \`${branch}\` at \`${head}\``;
  const when = entry === null ? "after the reset" : `as ${entry.id} after ${new Date(entry.resetAt * 1000).toISOString().slice(11, 19)}Z`;
  const follows = mode === "create" && arm ? " The arm and the session label are held with it and made right after." : "";
  const unattached = attached === null ? "" : `\n  NOT ATTACHED: ${attached}; once the PR exists, arm and label it by hand.`;
  return `pr-open: QUEUED, NOT FAILED -- GitHub is rate-limiting this account, so \`gh pr ${mode}\` was NOT sent; the gate holds it and makes it ${when}.${follows} `
    + `${where}. Do NOT rerun pr-open (that is a second copy) and do not ask a human: the work is finished, and the turn may end.${unattached}\n`;
}

/**
 * @param steps the `gh` argv of each follow-up step
 * @param deps the entry the call was held as and the function that attaches the steps to it
 * @param deps.entry the entry the call was held as, or null
 * @param deps.attach attaches the steps to that entry
 * @returns what went wrong attaching `steps` to the held call, or null when they are attached (or there was none to attach)
 */
function attachSteps(steps: string[][], { entry, attach }: { entry: { dir: string; id: string; } | null; attach: typeof attachFollowUps; }): string | null {
  if (steps.length === 0) return null;
  if (entry === null) return "the entry the wrapper held could not be found, so the arm and the label were NOT attached";
  return attachOrWhy(entry, steps, attach);
}

function attachOrWhy(entry: { dir: string; id: string; }, steps: string[][], attach: typeof attachFollowUps): string | null {
  try {
    attach(entry, steps);
    return null;
  } catch (error) {
    return `the arm and the label could not be attached (${messageOf(error)})`;
  }
}

/**
 * (#4898) A RATE-LIMITED CREATE IS HELD, NOT FAILED, and the steps after it travel with it. The arm and the label name the branch (`--head`, or
 * the tree's own), not a PR number, so they can be written down before the PR exists and made by the gate once the create has been.
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param deps the owner, the label reader and the branch
 * @param deps.owner the session the tree is stamped with, or null
 * @param deps.labelExists answers whether the repository has a label
 * @param deps.branch the branch the create is made from
 * @returns the label's own `gh` argv, preceded by the label's creation when the repository is known not to have it
 */
function labelStepsAfterCreate(mode: string, rest: string[], { owner, labelExists, branch }: { owner: string | null; labelExists?: (name: string, repo?: string) => boolean; branch: string | null; }): string[][] {
  const steps: string[][] = [];
  for (const args of labelAfterCreate(mode, rest, { owner, branch })) {
    steps.push(...labelStepsOf(args, rest, { owner, labelExists }));
  }
  return steps;
}

function labelStepsOf(args: string[], rest: string[], { owner, labelExists }: { owner: string | null; labelExists?: (name: string, repo?: string) => boolean; }): string[][] {
  const name = `${SESSION_PREFIX}${owner}`;
  const repo = flagAfter(rest, "--repo");
  if (labelExists !== undefined && !labelExists(name, ...(repo === null ? [] : [repo]))) return [rows().labelCreateArguments({ name, description: SESSION_LABEL_DESCRIPTION, repo }), args];
  return [args];
}

/**
 * THE SESSION LABEL BELONGS ON THE PR AT CREATION, NOT AT ARM -- and arming is the LAST thing that happens.
 *
 * `arm-pr.ts`'s `labelArmedPr` already copies a row's `session:*` onto the PR, but only when the PR is
 * armed (green AND convinced) and only via `closedRowNumbers(prBody)`. Both conditions fail on exactly the
 * population that needs routing:
 *
 *   - A PR that goes RED BEFORE IT IS EVER ARMED is unlabelled BY CONSTRUCTION. The label lands when the PR
 *     is about to merge -- when nobody needs to be told whose it is -- and is missing while it is stuck.
 *   - A PR declaring `Closes: none -- <reason>` (an accepted, merge-blocking-compliant declaration) names no
 *     row at all, so `closedRowNumbers` returns `[]` and `labelArmedPr` returns early. Such a PR is
 *     PERMANENTLY unroutable.
 *
 * Measured 2026-09-21: 11 of the last 20 merged PRs carried no `session:*` label. #1844 -- `orchestrator`'s
 * own nightly-batch scheduler -- went red with no label, so `work-gate.ts`'s `failingChecksOrder` fell back
 * to `product-manager`, whose entire job on that order is to find out whose PR it is and hand it back: an
 * extra session, an extra turn and an extra tick of latency, for a fact that was on disk the whole time.
 *
 * THE FACT IS ALREADY WRITTEN DOWN. `.a11y-owner` in the worktree root names the session that owns this
 * tree (#1128), `pr:open` runs from that tree, and 84 of the 93 worktrees on the agent host carry one. This
 * reads it -- it does not ask anyone to remember anything, which is the only kind of fix that has held in
 * this repository.
 *
 * NOTHING IS INVENTED. An unstamped tree yields no label rather than a guessed one -- `worktree-owner.ts`'s
 * own ruling, that a stamp naming nobody is worse than no stamp, applies with more force here because the
 * wrong session would then be woken for every red check. A retired or unknown owner is likewise refused,
 * for #1000's reason: a claim on the attribution record that no live session can answer for.
 *
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param options the worktree's stamped session, and the tree's own branch
 * @param options.owner the worktree's stamped session, or null when nobody stamped it
 * @param options.branch the tree's own branch, which the create was made from
 */
export function labelAfterCreate(mode: string, rest: string[], { owner, branch = null }: { owner: string | null; branch?: string | null; }): string[][] {
  if (mode !== "create" || owner === null) return [];
  if (!isOwnerSession(owner)) return [];
  return rows().labelArgumentsAfterCreate({ rest, branch, label: `${SESSION_PREFIX}${owner}` });
}

/**
 * #1277: A FAILED `gh pr create` SAYS WHERE IT STOPPED, IN ONE LINE, LIKE EVERY OTHER REFUSAL HERE.
 *
 * Measured 2026-09-13 11:32Z, filing #1254 while the account's GraphQL budget was exhausted: the
 * acceptance ran and passed, `gh pr create` failed, and the failure arrived as a raw `execFileSync`
 * throw -- 29 lines, 9 of them stack frames, ending in a dump whose `stdout: null, stderr: null` reads
 * as "the command produced no output" when the output is four lines above it. The two useful lines were
 * there; they were buried in twenty-seven that were not, in a file whose three deliberate refusals are
 * each a single sentence naming the remedy.
 *
 * THE SPAWN'S OWN MESSAGE IS NOT SWALLOWED, and it is worth being exact about which message that is:
 * `execFileSync` throws with "Command failed: <argv>", naming WHICH command died. The CAUSE -- the
 * `GraphQL: API rate limit already exceeded` that tells an operator to wait rather than to edit -- is
 * `gh`'s own, written to stderr, which `stdio: "inherit"` has already put on screen one line above. So
 * the two together are the answer and neither alone is; dropping the argv would leave a run that spawns
 * more than one `gh` unable to say which failed.
 *
 * The branch and head are here because the retry needs them, and reconstructing which head the
 * acceptance passed against is the thing the stack does not say at all.
 * The where-clause is chosen whole, since filling a template would print a detached HEAD's sha twice.
 * @param deps the create's mode, branch, head, and the message of the error
 * @param deps.mode `create` or `edit`
 * @param deps.branch the branch the create was made from, or `detached at` a commit
 * @param deps.head the commit it was opened at
 * @param deps.message the error's message
 */
export function sendFailureLine({ mode, branch, head, message }: { mode: string; branch: string; head: string; message: string; }) {
  const where = branch.startsWith("detached at ") ? `Detached at \`${head}\``
    : `Branch \`${branch}\` at \`${head}\``;
  return `pr-open: the body passed and the acceptance ran, but \`gh pr ${mode}\` FAILED -- nothing was `
    + `created. ${where}; retry the same command unchanged once the cause below is gone.`
    + `\n  ${message.split("\n")[0]}`;
}

/**
 * The owner label after a create, moved out of `sendToGitHub` unchanged but for `ensureLabel`.
 *
 * WARNED, NEVER EXIT 3, AND THAT ASYMMETRY IS THE POINT. An arm that fails leaves a PR that will not
 * merge -- a caller must know. A label that fails leaves a PR that is merely unroutable, which is the
 * state every PR was in before this existed; turning that into EXIT_LANDED_THEN_FAILED would make an
 * author retry, or worse hand-fix, a create that entirely succeeded. The line still prints, because a
 * silently unlabelled PR is how this defect survived 20 merges unnoticed.
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param deps the send's run and err seams, the owner, the label reader, and the branch
 * @param deps.run runs one `gh` call
 * @param deps.err prints a line
 * @param deps.owner the session to label with, or null
 * @param deps.labelExists answers whether the repository has a label
 * @param deps.branch the branch the create was made from
 */
function labelCreatedPr(mode: string, rest: string[], { run, err, owner, labelExists, branch }: {
        run: (args: string[]) => void; err: (line: string) => void; owner: string | null;
        labelExists?: (name: string, repo?: string) => boolean; branch: string | null;
    }) {
  for (const args of labelAfterCreate(mode, rest, { owner, branch })) {
    labelOrWarn(args, { run, err, owner, labelExists, rest });
  }
}

type LabelWarnDeps = {
  run: (args: string[]) => void; err: (line: string) => void; owner: string | null;
  labelExists?: (name: string, repo?: string) => boolean; rest: string[];
};

function labelOrWarn(args: string[], { run, err, owner, labelExists, rest }: LabelWarnDeps): void {
  try {
    ensureLabel(`${SESSION_PREFIX}${owner}`, { run, labelExists, repo: flagAfter(rest, "--repo") });
    run(args);
  } catch (error) {
    err(`pr-open: the PR was created but labelling it failed -- ${messageOf(error)}\n`
      + `  It carries no \`${SESSION_PREFIX}*\` label, so a red check on it wakes product-manager rather than its `
      + `author. Apply it by hand: \`gh pr edit <n> --add-label ${SESSION_PREFIX}${owner}\`.\n`);
  }
}

/**
 * #3639: `gh pr edit --add-label X` of a label the repository does not have is "not found" (read on
 * `session:worker-3510` in agent-org, 2026-10-05), and atomaut has none of the product repository's labels until
 * somebody makes them. So the label is MADE here when GitHub says it is absent. A failure to ask, or to create,
 * propagates to `labelCreatedPr`'s warning rather than being swallowed: the same outage as the missing label.
 * OFF when `labelExists` is not wired, like `rowBody`: the tests call `main` directly and must not reach `gh`.
 * @param name the label's name
 * @param deps the run seam, the label reader and the repository
 * @param deps.run runs one `gh` call
 * @param deps.labelExists answers whether the repository has the label
 * @param deps.repo the repository, or null for the default
 */
function ensureLabel(name: string, { run, labelExists, repo = null }: { run: (args: string[]) => void; labelExists?: (name: string, repo?: string) => boolean; repo?: string | null; }) {
  if (labelExists === undefined || labelExists(name, ...(repo === null ? [] : [repo]))) return;
  run(rows().labelCreateArguments({ name, description: SESSION_LABEL_DESCRIPTION, repo }));
}
/**
 * The entry the last `gh` call was held as, or null when none was (or an older wrapper left no file).
 * The file is consumed when it is read, because it is a per-process note, and the next call must not read this one's. No file means the call was not held, and nothing is guessed.
 * @param path the file the wrapper left its entry in
 */
export function readQueuedEntry(path: string = QUEUED_TO): { dir: string; id: string; resetAt: number; } | null {
  const text = textOfQueuedEntry(path);
  if (text === null) return null;
  const [dir, id, resetAt] = text.trim().split("\t");
  return dir && id && Number.isFinite(Number(resetAt)) ? { dir, id, resetAt: Number(resetAt) } : null;
}

function textOfQueuedEntry(path: string): string | null {
  try {
    return takeFileText(path);
  } catch {
    return null;
  }
}

function takeFileText(path: string): string {
  const text = readFileSync(path, "utf8");
  rmSync(path, { force: true });
  return text;
}
