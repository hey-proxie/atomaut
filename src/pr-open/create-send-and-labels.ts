/**
 * Sends a create or an edit through `gh`, then arms and labels the pull request that was made.
 * What a failed step says, and the session label, are in `create-send-and-labels/`.
 */
import { rows } from "../plugins/rows.ts";
import type { ArmStepsInput, BranchRead, BranchReadState, CiPendingInput, GitFactRead, SendDependencies } from "./create-send-and-labels.types.ts";
import { attemptOr, branchName, landedFailure, sendFailure } from "./create-send-and-labels/send-failures.ts";
import { labelCreatedPr } from "./create-send-and-labels/session-label.ts";
import { defaultGit } from "./git-and-row-reads.ts";
import type { CommandRead } from "./index.types.ts";
import { messageOf } from "./invocation-arguments.ts";
import { ownerOfTree } from "./pr-owner.ts";

/** `err` returns nothing, so a caller collecting lines cannot accidentally satisfy it with a length.
 * @param line the text to write to stderr
 */
export const writeError = (line: string) => {
  process.stderr.write(line);
};

export const PR_OPEN_ENV = "A11Y_PR_OPEN";
/**
 * `plugins/github/wrapper/gh` refuses `gh pr create` unless this variable is set (#4397), so the one create that may pass is this tool's. It is set on the `gh`
 * child alone: the row's Acceptance command runs from `process.env`, which never carries it.
 * @param commandArguments the arguments of the `gh` call
 */
export const defaultGh = (commandArguments: string[]) => {
  rows().runnerWith({ inherit: true, env: { [PR_OPEN_ENV]: "1" } })(commandArguments);
};
/**
 * The spawn, with its dependencies injected so the failure path has a test. `head` and `branch` are read only
 * when something has already gone wrong, so the happy path pays nothing for them.
 * `arm` false (a ticket-mode run, which never merges) sends the create and nothing after it: no arm, and no label where `owner` names none.
 * A failure after the create has landed is a partial success with its own code, not a nothing-sent refusal.
 * The git reads fall back to a placeholder, because a failing git would otherwise replace gh's own cause with a raw throw.
 * The branch is read once, after the create, so the arm and the label name the same branch even if the checkout moves.
 * The CI-pending line is printed last, only for a create that landed and was armed, so it is still on screen when the turn ends.
 * armAfterCreate returns a whole gh argv, so run takes it as given, not sliced.
 * @param mode the operation, `create` or `edit`
 * @param rest the args handed to `gh pr <mode>`
 * @param [dependencies]
 * @param dependencies.run the function
 * @param dependencies.git the function
 * @param dependencies.err the function
 * @param dependencies.owner the function
 * @param dependencies.labelExists the function
 * @param dependencies.arm the boolean
 * @returns the exit code: 0, EXIT_NOTHING_SENT, or EXIT_LANDED_THEN_FAILED
 */
export function sendToGitHub(mode: string, rest: string[], { run = defaultGh, git = defaultGit, err: printError = writeError, owner = ownerOfTree, labelExists, arm = true }: SendDependencies = {}): number {
  const { fact, head, eightCharHead, branch } = treeReads(mode, git);
  const failure = attemptOr(() => run(rows().pullWriteArguments(mode, rest)),
    (error) => sendFailure({ mode, error, fact, head, err: printError }));
  if (failure !== null) return failure;
  const landed = runArmSteps(mode, rest, { run, err: printError, arm, branch, fact, head });
  if (landed !== null) return landed;
  labelCreatedPr(mode, rest, { run, err: printError, owner: owner(), labelExists, branch: branch() });
  if (mode === "create") printError(ciPendingLine({ head: eightCharHead() }));
  return 0;
}

function treeReads(mode: string, git: CommandRead) {
  const fact = (commandArguments: string[], fallback: string): string => gitOr(git, commandArguments, fallback);
  return {
    fact,
    head: () => fact(["rev-parse", "--short", "HEAD"], "(unknown)"),
    eightCharHead: () => fact(["rev-parse", "--short=8", "HEAD"], "(unknown)"),
    branch: branchReader(mode, fact),
  };
}

function gitOr(git: CommandRead, commandArguments: string[], fallback: string): string {
  try {
    return git(commandArguments) || fallback;
  } catch {
    return fallback;
  }
}

function branchReader(mode: string, fact: GitFactRead): BranchRead {
  let branchRead: BranchReadState | null = null;
  return () => {
    if (mode !== "create") return null;
    if (branchRead === null) {
      const name = fact(["rev-parse", "--abbrev-ref", "HEAD"], "");
      branchRead = { value: name === "" || name === "HEAD" ? null : name };
    }
    return branchRead.value;
  };
}

function runArmSteps(mode: string, rest: string[], { run, err, arm, branch, fact, head }: ArmStepsInput): number | null {
  const armSteps = arm ? armAfterCreate(mode, rest, branch()) : [];
  for (const commandArguments of armSteps) {
    const landed = attemptOr(() => run(commandArguments), (error) => landedFailure({ mode, branch: branchName(fact), head: head(), step: commandArguments, message: messageOf(error), err }));
    if (landed !== null) return landed;
  }
  return null;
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
 * #2929: SAID AT THE MOMENT OF OPENING, because that is the only place every author is certain to be reading. A recap
 * ended "PR #2925 is open with its test passing" while `acceptance / run` and `gate` were red on that head: the author
 * had run a subset locally and the claim "passing" was that subset wearing CI's name. The author's turn cannot be held
 * open to wait for the checks, so the wording is fixed here, before the turn ends. It carries no judgment and changes
 * no exit code.
 * @param at the short head that was opened
 * @param at.head the string
 */
export function ciPendingLine({ head }: CiPendingInput): string {
  return `pr-open: opened \`${head}\` -- CI has NOT run on it. If a check goes red the gate wakes you with the result; `
    + `until then your recap must say \`opened, CI pending on ${head}\` and never "passing" until the checks on that head `
    + `are green. A local run of a subset (a test file, \`test:changed\`) is reported as that subset, not as passing.\n`;
}
