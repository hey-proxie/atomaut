/** The label beside `hold:board` that says why the board holds a pull request (contract 5.22, HEY-694). It holds nothing: no arm bot reads it. */
import type { HoldReasonChange } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";
import type { AsyncGh } from "../../index.types.ts";
import { changeOf, firstLine } from "../merge-queue.ts";
import type { ReasonChange, ReasonPut } from "../merge-queue.types.ts";
import { labelsOfAsync, putOnArguments, takeOffArguments, takeOffAsync } from "./hold-label.ts";

export const REASON_DESCRIPTION = "Why the board holds this pull request. hold:board is what holds it.";

const REASON_COLOR = "fbca04";

/**
 * Takes the labels `change.takeOff` off the pull request at `url`, then puts `change.put` on it, making the label first, and reads the labels back: true when all are as asked. It takes off first, so a call that fails halfway leaves no second reason on.
 * THROWS with the host's own first line, as for the hold.
 * @param url the address of the pull request
 * @param change the labels to take off and the one to put on
 * @param change.put the label to put on, if any
 * @param change.takeOff the labels to take off, if any
 * @param gh runs a `gh` call and resolves to its text
 */
export async function isReasonLabelledAsync(url: string, { put, takeOff = [] }: HoldReasonChange, gh: AsyncGh): Promise<boolean> {
  const { repository, number } = changeOf(url);
  try {
    return await isChangedAsync(gh, { repository, number, put, takeOff });
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/**
 * Makes the `change` and says whether the labels read back are as it asks.
 * @param gh runs a `gh` call and resolves to its text
 * @param change the pull request, and the labels to take off and put on
 */
async function isChangedAsync(gh: AsyncGh, change: ReasonChange): Promise<boolean> {
  const { repository, number, put, takeOff } = change;
  for (const label of takeOff) await takeOffAsync(gh, takeOffArguments(repository, number, label));
  if (put !== undefined) await putOnAsync(gh, { repository, number, label: put });
  const labels = await labelsOfAsync(repository, number, gh);
  return (put === undefined || labels.includes(put)) && takeOff.every((label) => !labels.includes(label));
}

/**
 * Makes the label in the repository, which `--force` leaves as it is but for its description and colour, and puts it on the pull request.
 * @param gh runs a `gh` call and resolves to its text
 * @param target the repository, the pull request's number and the label
 * @param target.repository the repository, as owner/name
 * @param target.number the number of the pull request
 * @param target.label the label's name
 */
async function putOnAsync(gh: AsyncGh, { repository, number, label }: ReasonPut): Promise<void> {
  await gh(["label", "create", label, "--force", "--description", REASON_DESCRIPTION, "--color", REASON_COLOR, "-R", repository]);
  await gh(putOnArguments(repository, number, label));
}
