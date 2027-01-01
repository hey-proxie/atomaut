/** The runs that resume a finished run's worker: a review round, and a talk session. */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { planReadOf } from "../ticket-reads/queue-ticket-text.ts";
import { carriedFields } from "./carried-fields.ts";
import type { Entry } from "./queue-entry.types.ts";
import type { PullRequest } from "./run-outcome.types.ts";

/**
 * A review run of `entry`'s ticket for `prs`, queued at `now`, resuming its worker. A Slack message already posted for them stays its link, and the
 * run keeps its footprint: its paths and the files of its pull requests, so it still holds them while it is live.
 */
export function reviewRound(entry: Entry, prs: readonly PullRequest[], now: number): Entry {
  const { ticket, repos, model, effort, planned, session, published, overlapOverride } = entry;
  return { ticket, repos, model, effort, ...(planned && { planned }), ...(session && { session }), ...(published && { published }),
    ...(overlapOverride && { overlapOverride }), ...carriedFields(entry), ...planReadOf(entry), review: prs, phase: "queued", queuedAt: now };
}

/**
 * What a talk session keeps of the round it replaces, so that the session is still that round: `cycleRound`, the wait cycle's run to give back (A11-497), `capRound`, the round cap's, whose decision is read as the session ends, `plannerRead`, the text its planner read, which its plan is checked against (HEY-253), and `roundScope`, the pull requests it leaves unheld (HEY-694). PURE.
 */
const roundOfItsOwn = ({ cycleRound, capRound, plannerRead, roundScope }: Entry) => ({ ...(cycleRound && { cycleRound }), ...(capRound && { capRound }), ...(plannerRead && { plannerRead }), ...(roundScope && { roundScope }) });

/**
 * A talk session for `entry`'s finished run, queued at `now`: the same ticket, session, batch and pull requests, so the run ends as the first one did. The run it
 * replaces is kept as `talkFrom`, and goes back on the board if the session cannot start. PURE.
 * The session resumes the run's own settings, which name the version folder it was prepared with: the pin goes with it. The pull requests the finished run listed stay with the session as its `review`, so they stay linked while its agent waits for a person.
 * @param entry the finished run a talk session is for
 * @param now the clock the session is queued at
 */
export function talkRound(entry: Entry, now: number): Entry {
  const before = withoutKeys(entry, "talkFrom");
  const { ticket, repos, model, effort, plan, planned, session, batch, published, overlapOverride, toolRoot, toolVersion, pluginCopy } = entry;
  const pin = { ...(toolRoot !== undefined && { toolRoot }), ...(toolVersion !== undefined && { toolVersion }), ...(pluginCopy !== undefined && { pluginCopy }) };
  const review = entry.review ?? (entry.outcome && "prs" in entry.outcome ? entry.outcome.prs : undefined);
  return { ticket, repos, model, effort, ...(plan && { plan }), ...(planned && { planned }), ...(session && { session }), ...(batch && { batch }),
    ...(review && { review }), ...(published && { published }), ...(overlapOverride && { overlapOverride }), ...carriedFields(entry), ...planReadOf(entry), ...pin,
    ...roundOfItsOwn(entry),
    talk: true, talkFrom: before, phase: "queued", queuedAt: now };
}
