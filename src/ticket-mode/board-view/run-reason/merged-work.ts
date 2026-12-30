// @ts-check
/**
 * What a card says of the pull requests of a run that merged: what completed it, what they declare, and a plan's steps.
 */
import { pullLabel } from "../pull-label.ts";
import { isCompletedEarly, settledByPulls } from "../pull-requests/pull-settled.ts";
import { runStatus } from "../pull-status-and-notes/status-and-holds.ts";
import { repeatedAfterMerge, stalledAfterMerge } from "../steps/plan-steps/after-merge.ts";
import { partLine, passLine, stepQueuedLine, stepRunningLine } from "../steps/plan-steps/card-lines.ts";
import { stackDepthLine, stepPausedLine } from "../steps/step-stack.ts";
import { openPulls, pullsOf, type ViewEntry } from "../view-types-and-filters.ts";
import { blockerClearedLine } from "../waits/blocker-cleared.ts";
import { hasOwnReason, isDeclarationUnread } from "../waits/declaration-wait.ts";
import { namingItsStop } from "./stop-naming.ts";

/** How many characters of a worker's words, or of a declaration, one card line quotes. */
const QUOTED_CHARS = 80;

/**
 * `text` cut to `QUOTED_CHARS` characters with an ellipsis, so a worker's long list does not fill a card's line.
 * @param text the words to cut
 */
const cutAt = (text: string): string => (text.length > QUOTED_CHARS ? `${text.slice(0, QUOTED_CHARS).trimEnd()} …` : text);

/**
 * The merged pull requests of a run, as the board names them. PURE.
 * @param entry the run's card entry
 */
const mergedLabels = (entry: ViewEntry): string[] => pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged").map(({ url }) => pullLabel(url));

/**
 * What completed a Completed run, or null: `completed: a11ign/agent-org #1815, a11ign/plugin #9 merged` (`the blocker cleared: a11ign/agent-org #1815 merged` for a run that ended `needs-human`), with `; 2 after-merge checks listed` once the board listed the
 * ticket's After-merge lines. A merged pull request that overruled the outcome's `partial` says so, naming both. A run Completed without a merged pull request of its own (a `done`, or the tracker's word) says nothing here. PURE.
 * @param entry the run's card entry
 */
export function completedLine(entry: ViewEntry): string | null {
  if (entry.phase !== "finished" || runStatus(entry) !== "completed") return null;
  const merged = pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged");
  if (merged.length === 0) return null;
  const listed = entry.afterMerge?.length ?? 0;
  const disagreement = overruledNote(entry);
  const head = blockerClearedLine(entry) ?? `completed: ${merged.map(({ url }) => pullLabel(url)).join(", ")} merged`;
  return `${head}${disagreement === null ? "" : `; ${disagreement}`}${listed > 0 ? `; ${listed} after-merge check${listed === 1 ? "" : "s"} listed` : ""}`;
}

/**
 * That a merged pull request's declaration disagreed with the run's outcome, naming both, or null when it did not: `its outcome said Partial: "…", but a11ign/announcement-emulator #2 said Closes A11-155,
 * so the board followed the pull request`. The outcome's words are quoted as written, cut at a sensible length. PURE.
 * @param entry the run's card entry
 */
function overruledNote(entry: ViewEntry): string | null {
  const overruled = entry.partialOverruled;
  if (overruled === undefined) return null;
  const said = overruled.outcome === null ? "nothing remains" : `Partial: "${cutAt(overruled.outcome)}"`;
  return `its outcome said ${said}, but ${overruled.urls.map(pullLabel).join(", ")} said ${cutAt(overruled.pull)}, so the board followed the pull request`;
}

/** What the card says of a run `entry` that stays on a step, in its `state`: a pass of a repeating step, or a further part of one; null for any other run. PURE. */
const continuedLine = (entry: ViewEntry, state: "queued" | "running"): string | null => passLine(entry, state) ?? partLine(entry, state);

/**
 * What the card says of a plan's steps, or null: that a step merged and the next is queued, or running once it started; and, on a finished run whose partial pull
 * requests merged with no next step to queue, why nothing was queued, or that they were a pass of a repeating step. The tracker's own word on the ticket comes first, as it does for the run's status.
 * Its outcome's words are not acted on until the merged bodies are read against them. PURE.
 * @param entry the run's card entry
 */
export function stepNote(entry: ViewEntry): string | null {
  const merged = entry.steps ?? [];
  if (entry.phase === "queued") return stepPausedLine(entry) ?? continuedLine(entry, "queued") ?? stepQueuedLine(merged);
  if (entry.phase !== "finished") return continuedLine(entry, "running") ?? stepRunningLine(merged);
  if (isCompletedEarly(entry)) return completedEarlyLine(entry);
  const isSettled = ["completed", "canceled", "duplicate"].includes(entry.trackerState ?? "");
  if (isSettled || entry.partial === undefined || settledByPulls(entry) !== "completed") return stepPausedLine(entry) ?? stackDepthLine(entry);
  if (entry.declared === undefined) return readingLine(entry);
  return mergedNote(entry);
}

/**
 * What the card says of a merged run whose bodies are not read yet, or null: that they are being read, or, once that failed or is overdue, why. A run that needs a person for its own reason says that instead. Its outcome's words are not acted on until the bodies are read against them. PURE.
 * @param entry the run's card entry
 */
export function declarationLine(entry: ViewEntry): string | null {
  if (!isDeclarationUnread(entry) || hasOwnReason(entry)) return null;
  const unread = entry.declarationUnread;
  return unread === undefined ? readingLine(entry) : namingItsStop(entry, `could not read ${declaredWords(entry)}: ${unread.why}`);
}

/** What the board reads of the merged pull requests of the run `entry`, as the card names it. PURE. */
const declaredWords = (entry: ViewEntry): string => `what ${mergedLabels(entry).join(", ")} declared (Closes or Partial:)`;

/** The card's words for the merged run `entry`, whose bodies are being read. PURE. */
const readingLine = (entry: ViewEntry): string => `reading ${declaredWords(entry)} before acting on its merge`;

/**
 * What the card says of the merged partial pull requests of `entry` whose bodies were read, or null: why they queued nothing or that they were a pass of a repeating step, and that they overruled the outcome's words. PURE.
 * @param entry the run's card entry
 */
function mergedNote(entry: ViewEntry): string | null {
  const said = [stalledAfterMerge(entry) ?? repeatedAfterMerge(entry), overruledNote(entry)].filter((part) => part !== null);
  return said.length === 0 ? null : said.join(". ");
}

/**
 * What the card says of a run whose ticket the tracker completed while its work was partial and the board did not put back: what the tracker did, what the run still has to do, and why
 * the board could not undo it. Said of a partial pull request that merged, and of a later step whose own pull requests are still open. PURE.
 * @param entry the run's card entry
 */
function completedEarlyLine(entry: ViewEntry): string {
  const open = openPulls(entry).map(({ url }) => pullLabel(url));
  const last = (entry.steps ?? []).at(-1);
  const cause = entry.partial === undefined ? `${last === undefined ? "its" : `step ${last.step + 1}'s`} pull request${open.length === 1 ? " is" : "s are"} not merged (${open.join(", ")})`
    : `its last merged pull request declared Partial: ${entry.partial}`;
  return `Done in the tracker, but ${cause}; the board could not put it back (${entry.reopenFailure ?? "it has not been asked yet"})`;
}
