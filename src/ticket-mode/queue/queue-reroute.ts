// @ts-check
import { replace, retry, type Outcome, type Queue, type Entry } from "./queue-entries-and-outcomes.ts";
import { finish } from "./queue-transitions.ts";

/** What `finish` records of the run that ended: its tokens and Claude session. */
type RunRecord = Readonly<{ tokens?: Entry["tokens"]; session?: string; outcomeRun?: Entry["outcomeRun"] }>;

/**
 * A run that ended `wrong-repo` naming `repo`, a repository of the organisation, is moved there and queued again at once: the outcome is logged as the run's ending, as any other would be, the repository becomes the one it is planned
 * for, and a fresh worker is queued in it. Nothing is handed to a person, so it logs no Needs-you event. The repository is set after the retry, which builds the entry afresh and so would drop it. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 * @param move where the run ended and the repository it moves to
 * @param move.outcome how the run ended
 * @param move.repo the repository the run is moved to
 * @param move.now the time the run is queued again, in milliseconds
 * @param move.record what `finish` records of the run that ended
 */
export function reroute(queue: Queue, key: string, { outcome, repo, now, record = {} }: Readonly<{ outcome: Outcome; repo: string; now: number; record?: RunRecord }>): Queue {
  return replace(retry(finish(queue, key, { outcome, now, record }), key, { now, why: "rerouted" }), key, (entry) => (entry.phase === "queued" ? { ...entry, plannedRepo: repo } : entry));
}
