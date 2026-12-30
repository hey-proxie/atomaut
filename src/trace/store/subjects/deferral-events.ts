/**
 * The ended deferrals of the gate's log, as events of the store.
 */
import type { EndedDeferral } from "../../../queue/deferral-log.types.ts";
import { subjectOfSession } from "../../../ticket-mode/outcomes/session-subject.ts";
import type { TraceEvent } from "../event-types.ts";
import { subjectOf, subjectsOf } from "./cause-key.ts";

/**
 * One event per ended deferral of the gate's log (`deferral-log.ts`). The id is made of the cause key and the start, so a line read twice (a tick killed between the log and `wake-deferred` appends it
 * again) is the one event. `at` is the END, which is when the store learned of it; the start is `startedAt`.
 * @param spans the deferrals the gate's log ended, one per entry
 * @param rowRepository the name of the primary repository, for a session that names no row or pull request
 */
export function eventsOfDeferrals(spans: EndedDeferral[], rowRepository: string): TraceEvent[] {
  return spans.map(({ key, startMs, endMs, how }) => {
    const [session = key, cause = null] = key.split("/", 2);
    const subject = subjectOf(key);
    const several = subjectsOf(key);
    const isSessionOnly = subject.row === null && subject.pr === null && !several.rows && !several.prs;
    const named = isSessionOnly ? subjectOfSession(session, rowRepository) : { ...subject, ...several };
    return { id: `deferral:${key}:${startMs}`, kind: "deferral", source: "deferral-log", at: endMs, session, ...named, cause, causeKey: key, wakeId: null, startedAt: startMs, completedAt: endMs, how };
  });
}
