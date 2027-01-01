// @ts-check
/**
 * The four things that hold after every recovery: no external action was made twice, no commit or queued ticket was lost, no claim is held by a run that ended, and nothing reads as complete that is not.
 * PURE: each reads what {@link Observed} holds and answers one sentence for each breach.
 */
import type { Observed, ObservedRun } from "./invariants.types.ts";

/** Every breach of the four in `observed`, none when they all hold. */
export const brokenInvariants = (observed: Observed): string[] => [...madeTwice(observed), ...lostWork(observed), ...staleClaims(observed), ...falseCompletions(observed)];

/** The values of `all` that are there more than once, each once. */
const repeated = (all: readonly string[]): string[] => [...new Set(all.filter((value, at) => all.indexOf(value) !== at))];

function madeTwice({ writes, doubled }: Observed): string[] {
  const written = repeated(writes.map(({ key, purpose }) => `${key}: ${purpose}`)).map((write) => `made twice: ${write}`);
  const open = [...new Set(doubled)].map((key) => `made twice: ${key} had two workspaces open`);
  return [...written, ...open];
}

function lostWork({ queued, runs, commits, pulls }: Observed): string[] {
  const tickets = queued.filter((key) => runs.every((run) => run.key !== key)).map((key) => `lost: ${key} is no longer on the queue`);
  const gone = commits.filter(({ isKept }) => !isKept).map(({ key, name }) => `lost: ${key}'s commit ${name} is gone`);
  const unrecorded = pulls.filter(({ key, url, isMerged }) => !isMerged && runs.every((run) => run.key !== key || !run.pulls.includes(url)));
  return [...tickets, ...gone, ...unrecorded.map(({ key, url }) => `lost: ${key}'s run has no record of its open pull request ${url}`)];
}

function staleClaims({ runs, workspaces }: Observed): string[] {
  const held = workspaces.filter(({ key }) => runs.some((run) => run.key === key && run.isOver));
  return held.map(({ id, key }) => `stale claim: ${key}'s run ended and still holds workspace ${id}`);
}

function falseCompletions(observed: Observed): string[] {
  return observed.runs.flatMap((run) => {
    const why = whyNotComplete(run, observed);
    return why === null ? [] : `falsely complete: ${run.key} ${why}`;
  });
}

/**
 * Why a run that reads as complete is not; null when it is, or does not read so.
 * @param run the run as the scenario left it
 * @param run.key its ticket
 * @param run.status what it reads
 * @param observed what the scenario left behind
 * @param observed.writes the board's writes
 * @param observed.pulls the pull requests opened
 * @param observed.outcomes what the workers wrote
 */
function whyNotComplete({ key, status }: ObservedRun, { writes, pulls, outcomes }: Observed): string | null {
  const isCompleted = status === "completed" || writes.some((write) => write.key === key && write.purpose === "complete");
  const open = pulls.find((pull) => pull.key === key && !pull.isMerged);
  if (isCompleted && open !== undefined) return `reads completed while ${open.url} has not merged`;
  return status === "checked" && !(outcomes.get(key)?.has("checked") ?? false) ? "reads checked, which no worker of it wrote" : null;
}
