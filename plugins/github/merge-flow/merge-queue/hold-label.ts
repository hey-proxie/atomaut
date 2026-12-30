import type { AsyncGh, FailedCall, Gh } from "../../index.types.ts";
import { PER_PAGE } from "./page-size.ts";

/** The label the board puts on a pull request it holds back from the arm bot: every arm bot in the org skips a pull request with a label that starts `hold:` (core's `HOLD_PREFIX`). */
export const HOLD_LABEL = "hold:board";

/** GitHub refuses a label description over this many characters (HTTP 422), so the hold label could not be made while the text was longer. */
export const LABEL_DESCRIPTION_MAX = 100;

export const HOLD_DESCRIPTION = "Held by the board: a round is due, a person holds it, or the queue removed it 3 times.";

const HOLD_COLOR = "d93f0b";

/** What GitHub's REST answer for a label that is not there says. */
const NOT_THERE = /HTTP 404|Not Found|does not exist/i;

/**
 * The `gh` arguments that read the labels of pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
export const labelsArguments = (repository: string, number: number): string[] => ["api", `repos/${repository}/issues/${number}/labels?per_page=${PER_PAGE}`];

/**
 * The `gh` arguments that take the hold label off pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const liftArguments = (repository: string, number: number): string[] => ["api", "-X", "DELETE", `repos/${repository}/issues/${number}/labels/${encodeURIComponent(HOLD_LABEL)}`];

/**
 * The `gh` arguments that make the hold label, which `--force` leaves as it is but for its description.
 * @param repository the repository, as owner/name
 */
const makeLabelArguments = (repository: string): string[] => ["label", "create", HOLD_LABEL, "--force", "--description", HOLD_DESCRIPTION, "--color", HOLD_COLOR, "-R", repository];

/**
 * The `gh` arguments that put the hold label on pull request `number` of `repository`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 */
const putLabelArguments = (repository: string, number: number): string[] => ["api", "-X", "POST", `repos/${repository}/issues/${number}/labels`, "-f", `labels[]=${HOLD_LABEL}`];

export const isHeld = (labels: readonly string[]): boolean => labels.includes(HOLD_LABEL);

export const isLifted = (labels: readonly string[]): boolean => !labels.includes(HOLD_LABEL);

/**
 * The label names a pull request has, as `gh` reads them back.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
export const labelsOf = (repository: string, number: number, gh: Gh): string[] => labelNamesIn(gh(labelsArguments(repository, number)));

/**
 * The names of the labels in the text `gh` printed. THROWS when the answer is not a list.
 * @param text the text `gh` printed for the labels
 */
export function labelNamesIn(text: string): string[] {
  const labels: unknown = JSON.parse(text);
  if (!Array.isArray(labels)) throw new TypeError("the labels of the pull request did not answer");
  return labels.map((label) => String(label?.name));
}

/**
 * {@link labelsOf} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
export const labelsOfAsync = async (repository: string, number: number, gh: AsyncGh): Promise<string[]> => labelNamesIn(await gh(labelsArguments(repository, number)));

/**
 * Puts the hold label on, making the label first when the repository has none.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
export function placeHold(repository: string, number: number, gh: Gh): void {
  gh(makeLabelArguments(repository));
  gh(putLabelArguments(repository, number));
}

/**
 * {@link placeHold} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
export async function placeHoldAsync(repository: string, number: number, gh: AsyncGh): Promise<void> {
  await gh(makeLabelArguments(repository));
  await gh(putLabelArguments(repository, number));
}

/**
 * Takes the hold label off, or finds it already gone.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and returns its text
 */
export function liftHold(repository: string, number: number, gh: Gh): void {
  try {
    gh(liftArguments(repository, number));
  } catch (error) {
    if (!isNotThere(error)) throw error;
  }
}

/**
 * {@link liftHold} without holding the process still.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param gh runs a `gh` call and resolves to its text
 */
export async function liftHoldAsync(repository: string, number: number, gh: AsyncGh): Promise<void> {
  try {
    await gh(liftArguments(repository, number));
  } catch (error) {
    if (!isNotThere(error)) throw error;
  }
}

/**
 * Whether the refusal `error` says the label is not there: a label GitHub says is not there is a label that is off.
 * @param error the error a `gh` call threw
 */
function isNotThere(error: unknown): boolean {
  const { stderr } = error as FailedCall;
  return NOT_THERE.test(`${typeof stderr === "string" ? stderr : ""}\n${String((error as Error)?.message ?? error)}`);
}
