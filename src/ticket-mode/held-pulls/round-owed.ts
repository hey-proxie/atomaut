// @ts-check
/**
 * module: whether the round a pull request with changes requested is owed is queued or running, or why there is none (HEY-679) -- PURE
 */
import { isWatched } from "../board-view/pull-status-and-notes/pull-watch.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_FEEDBACK_ROUNDS } from "../queue/rounds/queue-round-cap.ts";
import type { NoRound, RoundFacts, RoundOwed } from "./index.types.ts";

/**
 * The round the run of `facts` owes its pull request's requested changes. PURE.
 * @param facts the run, the pull request, its hold and whether a round already answered the review
 */
export function roundOwed(facts: RoundFacts): RoundOwed {
  const { entry, isAnswered } = facts;
  if (entry.phase === "queued") return { state: "queued" };
  if (entry.phase !== "finished") return { state: "running" };
  const why = stopOf(facts);
  if (why !== null) return none(why);
  return isAnswered ? { state: "answered" } : { state: "none", why: "the board has not read the review yet", unread: true };
}

const none = (why: string): NoRound => ({ state: "none", why });

/** What keeps the finished run `entry` from getting a round on the pull request at `url`, by what `hold`s it, or null when nothing does. PURE. */
function stopOf({ entry, url, hold }: RoundFacts): string | null {
  if (hold?.onPurpose !== undefined || hold?.byHand !== undefined || hold?.person !== undefined) return "it is held on purpose";
  if (entry.waitingOnTicket !== undefined) return `the run waits on ${entry.waitingOnTicket.key}`;
  return standoffStop(entry, url) ?? endStop(entry);
}

function standoffStop({ standoff }: Entry, url: string): string | null {
  if (standoff?.url !== url) return null;
  return standoff.stage === "done" ? "its stand-off is over, and a person decides it" : "a stand-off over its review is being decided";
}

/** Why the way the run `entry` ended leaves it with no round, or null when the board resumes it. PURE. */
function endStop(entry: Entry): string | null {
  if (entry.handedBack !== undefined) return (entry.rounds ?? 0) >= MAX_FEEDBACK_ROUNDS ? "the round cap is spent" : "the run was handed to a person";
  if (isWatched(entry)) return null;
  if (isParked(entry)) return "its run is parked on a question";
  return `the board does not resume a run that ended ${entry.outcome?.kind ?? "without an outcome"}`;
}
