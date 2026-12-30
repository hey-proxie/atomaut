/** The incident of a red `main`. */
import type { RunAnswer } from "../answers.types.ts";
import { span } from "../stall.ts";
import { concludedAt, currentStreak, lastRun, newestFirst } from "./run-history.ts";

const SHA_LENGTH = 7;

/**
 * `main` is red when the newest run that said `success` or `failure` said `failure`. A cancelled, skipped or still-running run says
 * nothing about `main` and is looked through (`trunk-red.ts`'s rule, restated because a leaf cannot import it). No verdict at all is no
 * event: there is nothing to say and nothing to clear.
 * @param runs the runs of `trunk.yml` on `main`, in any order
 * @param now the current time in ms
 */
export function trunkRedEvents(runs: RunAnswer[], now: number): Record<string, unknown>[] {
  const verdicts = newestFirst(runs).filter((run) => run.status === "completed" && ["success", "failure"].includes(String(run.conclusion)));
  if (verdicts.length === 0) return [];
  const base = { key: "incident:trunk-red", kind: "incident", severity: "critical" };
  if (verdicts[0].conclusion === "success") {
    return [{ ...base, firstSeenAt: now, text: "main is green again.", links: [verdicts[0].html_url].filter(Boolean), resolved: true }];
  }
  const streak = currentStreak(verdicts, (run) => run.conclusion === "failure");
  const since = concludedAt(lastRun(streak));
  return [{ ...base, firstSeenAt: since, resolved: false, links: [streak[0].html_url].filter(Boolean),
    text: `main is red: trunk.yml failed at ${String(streak[0].head_sha ?? "an unknown commit").slice(0, SHA_LENGTH)}, red for ${span(now - since)}.` }];
}
