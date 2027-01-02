import type { AsyncGh, FailedCall, Gh } from "../index.types.ts";
import { pullOf } from "../pulls/pull-feedback/pull-address.ts";
import type { AsyncHoldChange, ChangeAddress, HoldChange } from "./merge-queue.types.ts";
import { armStateArguments, armStateIn, disarmCalls, isDisarmed } from "./merge-queue/arm-state.ts";
import { isHeld, isLifted, labelNamesIn, labelsArguments, labelsOf, labelsOfAsync, liftHold, liftHoldAsync, placeHold, placeHoldAsync } from "./merge-queue/hold-label.ts";

/**
 * The board's hold on a pull request (A11-264, HEY-305): held from merging with the hold label, its auto-merge off and out of the merge queue, and released by taking the label off.
 * `merge-queue/` holds the parts, and what the board reads of a removal from the queue: the failing run and the queued head.
 */

/**
 * Holds the pull request at `url` from merging: puts {@link HOLD_LABEL} on it, then turns auto-merge off, then takes it out of the merge queue, and reads all three back. The label goes first so that no arm bot arms it in between.
 * True when all three are as asked. `gh` runs each call. THROWS, in GitHub's own first line, for an address that is no pull request and for a call GitHub refuses.
 * It writes, so it is made only when the board is about to hold, not with the watch's reads.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and returns its text
 */
export function isPullRequestHeld(url: string, gh: Gh): boolean {
  const { repository, number } = changeOf(url);
  try {
    return isHoldConfirmed(repository, number, gh);
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * The writes of a hold of pull request `number` of `repository`, then its read back, each run by `gh`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
function isHoldConfirmed(repository: string, number: number, gh: Gh): boolean {
  placeHold(repository, number, gh);
  const armedBefore = armStateIn(gh(armStateArguments(repository, number)));
  for (const call of disarmCalls(repository, number, armedBefore)) gh(call);
  const labels = labelNamesIn(gh(labelsArguments(repository, number)));
  const state = armStateIn(gh(armStateArguments(repository, number)));
  return isHeld(labels) && isDisarmed(state);
}

/**
 * {@link isPullRequestHeld} of the pull request at `url` without holding the process still, each call run by `gh`.
 * @param url the address of the pull request to hold
 * @param gh runs a `gh` call and resolves to its text
 */
export async function isPullRequestHeldAsync(url: string, gh: AsyncGh): Promise<boolean> {
  const { repository, number } = changeOf(url);
  try {
    return await isHoldConfirmedAsync(repository, number, gh);
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * {@link isHoldConfirmed} without holding the process still: `repository`, `number` and `gh` as there.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
async function isHoldConfirmedAsync(repository: string, number: number, gh: AsyncGh): Promise<boolean> {
  await placeHoldAsync(repository, number, gh);
  const armedBefore = armStateIn(await gh(armStateArguments(repository, number)));
  for (const call of disarmCalls(repository, number, armedBefore)) await gh(call);
  const labels = labelNamesIn(await gh(labelsArguments(repository, number)));
  const state = armStateIn(await gh(armStateArguments(repository, number)));
  return isHeld(labels) && isDisarmed(state);
}

/**
 * Takes {@link HOLD_LABEL} off the pull request at `url` and reads the labels back: true when it is off, and when it was never on. It arms nothing. THROWS as {@link isPullRequestHeld} does.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and returns its text
 */
export const isPullRequestReleased = (url: string, gh: Gh): boolean => isLabelChangeConfirmed(url, { change: (repository, number) => liftHold(repository, number, gh), asked: isLifted, gh });

/**
 * Runs `change` on the labels of the pull request at `url`, then reads them back: true when `asked` says they are as the change meant. THROWS, in GitHub's own first line, for a call GitHub refuses. The release uses it.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and returns its text
 */
function isLabelChangeConfirmed(url: string, { change, asked, gh }: HoldChange): boolean {
  const { repository, number } = changeOf(url);
  try {
    change(repository, number);
    return asked(labelsOf(repository, number, gh));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * {@link isPullRequestReleased} without holding the process still.
 * @param url the address of the pull request to release
 * @param gh runs a `gh` call and resolves to its text
 */
export const isPullRequestReleasedAsync = (url: string, gh: AsyncGh): Promise<boolean> => isLabelChangeConfirmedAsync(url, { change: (repository, number) => liftHoldAsync(repository, number, gh), asked: isLifted, gh });

/**
 * {@link isLabelChangeConfirmed} without holding the process still.
 * @param url the address of the pull request
 * @param options the change, the check of its result and the runner, each named below
 * @param options.change makes the change to the pull request's labels
 * @param options.asked says whether the labels read back are as the change meant
 * @param options.gh runs a `gh` call and resolves to its text
 */
async function isLabelChangeConfirmedAsync(url: string, { change, asked, gh }: AsyncHoldChange): Promise<boolean> {
  const { repository, number } = changeOf(url);
  try {
    await change(repository, number);
    return asked(await labelsOfAsync(repository, number, gh));
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * The repository (`owner/name`) and number of the pull request at `url`. THROWS for an address that is no pull request.
 * @param url the address of the pull request
 */
export function changeOf(url: string): ChangeAddress {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return { repository: `${pull.owner}/${pull.repo}`, number: pull.number };
}

/**
 * The first line `gh` printed that says something, with the command `execFileSync`-style messages begin with left out.
 * @param error the error a `gh` call threw
 */
export function firstLine(error: unknown): string {
  const { stderr } = error as FailedCall;
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((error as Error)?.message ?? error);
  return text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused the request";
}
