/**
 * Which candidate wins, from what the builders and reviewers answered. PURE.
 */
import type { Built, Candidate, CandidateName, Result, Reviewed, Round } from "./competition.types.ts";

const NAMES: readonly CandidateName[] = ["a", "b"];

/**
 * The result the builds alone give, or null when two candidates qualify and reviewers must choose.
 * @param builds what builder a and builder b answered
 * @param spent the limit that let a program not start, if one did
 */
export function choiceOfBuilds(builds: readonly (Built | undefined)[], spent: string | undefined): Result | null {
  const standing = qualifying(builds);
  if (spent !== undefined) return choiceWhenSpent(standing, spent);
  if (builds.every((built) => built?.kind === "lost")) return { kind: "ordinary", reason: "both builders were lost to their provider" };
  if (standing.length === 0) return person("no candidate qualifies", builds);
  return standing.length === 1 ? winner(standing[0], "the only candidate that qualifies") : null;
}

/** The candidates of `builds` that finished, changed something and passed the check. */
export function qualifying(builds: readonly (Built | undefined)[]): Candidate[] {
  return builds.flatMap((built, at) => {
    const isQualified = built?.kind === "built" && built.isCheckPassed && built.changedLines > 0;
    return isQualified ? { name: NAMES[at], changedLines: built.changedLines, patch: built.patch } : [];
  });
}

/** With the limit `spent`: a sole candidate still `standing` wins, and otherwise the ordinary run starts. */
export function choiceWhenSpent(standing: readonly Candidate[], spent: string): Result {
  return standing.length === 1 ? winner(standing[0], `the only candidate that qualified when ${spent}`) : { kind: "ordinary", reason: spent };
}

/**
 * The result a round of reviews gives, or null when the reviewers disagree and another round may follow.
 * @param round the round's outcome
 * @param round.standing the candidates still standing
 * @param round.reviews this round's answers
 * @param round.isLast whether no round follows
 * @param builds what the builders answered, whose patches a person is named
 */
export function choiceOfRound({ standing, reviews, isLast }: Round, builds: readonly (Built | undefined)[]): Result | null {
  if (standing.length === 0) return person("each candidate has a proven blocking finding", builds);
  if (standing.length === 1) return winner(standing[0], "the other candidate has a proven blocking finding");
  if (reviews.every(({ picked }) => picked === null)) return person("no reviewer can be asked", builds);
  return choiceOfPreferences({ standing, reviews, isLast }, builds);
}

/**
 * The choice between two standing candidates by what the reviewers that could be asked prefer.
 * @param round the round's outcome
 * @param round.standing the two candidates
 * @param round.reviews this round's answers
 * @param round.isLast whether no round follows
 * @param builds what the builders answered
 */
function choiceOfPreferences({ standing, reviews, isLast }: Round, builds: readonly (Built | undefined)[]): Result | null {
  const [forFirst, forSecond] = standing.map(({ name }) => reviews.filter(({ picked }) => picked === name).length);
  if (forFirst === 0 && forSecond === 0) return smaller(standing) ?? person("the reviewers call the candidates equal, and their changes are the same size", builds);
  if (forFirst === 0 || forSecond === 0) return winner(standing[forFirst === 0 ? 1 : 0], "every reviewer with a preference prefers it");
  if (!isLast) return null;
  if (forFirst === forSecond) return person("the reviewers are evenly split after the last round", builds);
  return winner(standing[forFirst > forSecond ? 0 : 1], "most reviewers prefer it after the last round");
}

/** Of the candidates `first` and `second`, the one with the smaller change, or null when they are the same size. */
function smaller([first, second]: readonly Candidate[]): Result | null {
  if (first.changedLines === second.changedLines) return null;
  return winner(first.changedLines < second.changedLines ? first : second, "the reviewers call the candidates equal, and its change is smaller");
}

/** The result that hands a candidate on, by its `name` and `patch`, for the `reason` given. */
function winner({ name, patch }: Candidate, reason: string): Result {
  return { kind: "winner", candidate: name, patch, reason };
}

/** A case for a person: `why`, and where each patch of `builds` is. */
function person(why: string, builds: readonly (Built | undefined)[]): Result {
  const patches = builds.flatMap((built, at) => (built?.kind === "built" ? `${NAMES[at]}: ${built.patch}` : []));
  return { kind: "person", reason: patches.length === 0 ? why : `${why} (${patches.join(", ")})` };
}

/** The candidates `standing` with no proven blocking finding in any of the `reviews`, and no broken contract the reviewers agree on (`contracted`). */
export function unblocked(standing: readonly Candidate[], reviews: readonly Reviewed[], contracted: readonly CandidateName[]): Candidate[] {
  return standing.filter(({ name }) => !contracted.includes(name) && reviews.every(({ blocks }) => !blocks.includes(name)));
}
