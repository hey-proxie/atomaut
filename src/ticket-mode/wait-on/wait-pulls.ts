import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { PullTrouble } from "./wait-pulls.types.ts";
import type { TroubleKinds, TroubleOptions } from "./wait-pulls.types.ts";

/** How long a review asking for changes may stand on a pull request an idle worker waits on before the run reads Needs you, in minutes. */
export const WAITED_BLOCK_MINUTES = 60;

/**
 * What the newest review on the head says, as the host gave it: its own verdict at the head, else GitHub's decision when the host says no verdict at all.
 * @param read what the host reported for the pull request
 */
export const isAskingForChanges = (read: PullFeedback): boolean => ((read.verdictAtHead === undefined ? read.reviewDecision : read.verdictAtHead) === "changes-requested");

/**
 * The trouble an open pull request has now, or null for one that is clear, merged or closed (a merge or a close is the wait's own end, which it is woken for). `reviewIsTheWait` leaves the review out: a wait `until: "reviewed"` ends on that review,
 * and the worker is woken for it by the wait. A red check is a required one (`failing`, which counts every check where none is required), as the board answers a run's own.
 * A worker that waits for a pull request to merge gets nothing from waiting while the request has one of these troubles, since its wait only ends at its `until`.
 * @param url the pull request's web address
 * @param read what the host reported for the pull request
 * @param options the switches for the check
 * @param options.reviewIsTheWait true when the wait itself ends on a review, which the check then leaves out
 */
export function troubleOf(url: string, read: PullFeedback, { reviewIsTheWait = false }: Readonly<TroubleOptions> = {}): PullTrouble | null {
  if (read.state !== "open") return null;
  const isChanges = !reviewIsTheWait && isAskingForChanges(read);
  const failing = read.failing;
  const parts = [
    ...(isChanges ? ["has a review asking for changes on its current head"] : []),
    ...(failing.length > 0 ? [`has failing required checks (${failing.join(", ")})`] : []),
    ...(read.conflicting ? ["conflicts with its base"] : []),
  ];
  if (parts.length === 0) return null;
  return { sig: `${read.head ?? ""}|${kindsOf({ changes: isChanges, failing, conflicting: read.conflicting })}`, changes: isChanges, line: `${pullLabel(url)} ${parts.join(" and ")}` };
}

/**
 * The kinds of trouble a pull request has, as the signature names them.
 * @param trouble the switches of the trouble
 * @param trouble.changes whether a review asks for changes
 * @param trouble.failing the failing required checks, by name
 * @param trouble.conflicting whether the pull request conflicts with its base
 */
/**
 * Orders two strings by their UTF-16 code units, as the plain default sort does.
 * @param a the first string
 * @param b the second string
 */
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

function kindsOf({ changes, failing, conflicting }: Readonly<TroubleKinds>): string {
  const kinds = [changes ? "changes" : "", failing.length > 0 ? `checks:${[...failing].toSorted(compareCodeUnits).join(",")}` : "", conflicting ? "conflict" : ""].filter((kind) => kind !== "");
  return kinds.join("|");
}

/**
 * The one line sent to an idle worker for the pull requests that need it. One line, as every prompt of the board is: a new line typed into a pane submits it early.
 * @param lines the trouble line of each pull request that needs the worker
 */
export const troublePrompt = (lines: readonly string[]): string =>
  `A pull request you wait on or opened needs you: ${lines.join("; ")}. Read what it says (gh pr view <url> --comments, gh pr checks <url>), if it is yours, fix it on its branch and push; if it is not, say so. Then write a new working outcome for what you still wait on, or the outcome the run ends on. Waiting for it to merge as it stands waits for nothing.`;
