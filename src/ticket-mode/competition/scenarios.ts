/**
 * One simulated competition for each case the rules must settle.
 */
import { built, failing, picks } from "./fakes.ts";
import type { Scenario } from "./fakes.types.ts";

const GOOD = [built("a", 40), built("b", 60)] as const;
const LOST = { kind: "lost" } as const;
/** The reviewers disagree in every `_round`: the first `reviewer` prefers a, every other prefers b. */
const split = (_round: number, reviewer: number) => picks(reviewer === 1 ? "a" : "b");

export const SCENARIOS: readonly Scenario[] = [
  { name: "winner", shows: "one build passes the check and the other does not", builds: [failing("a", 40), built("b", 60)] },
  { name: "preferred", shows: "every reviewer prefers the same candidate", builds: GOOD, reviews: () => picks("b") },
  { name: "equal", shows: "every reviewer calls them equal, so the smaller change wins", builds: GOOD, reviews: () => picks("tie") },
  { name: "equal-size", shows: "every reviewer calls them equal and the changes are the same size", builds: [built("a", 40), built("b", 40)], reviews: () => picks("tie") },
  { name: "disagreement", shows: "3 reviewers disagree, and after the last round the majority wins", builds: GOOD, limits: { reviewers: 3 }, reviews: split },
  { name: "even-split", shows: "the reviewers stay evenly split after the last round", builds: GOOD, reviews: split },
  { name: "proven-finding", shows: "a proven finding blocks the candidate the reviewers preferred", builds: GOOD, reviews: () => picks("a", "a") },
  { name: "both-failing", shows: "both builds fail the check", builds: [failing("a", 40), failing("b", 60)] },
  { name: "one-provider-lost", shows: "one builder loses its provider, and the other competes alone", builds: [LOST, built("b", 60)] },
  { name: "both-providers-lost", shows: "both builders lose their provider", builds: [LOST, LOST] },
  { name: "no-reviewer", shows: "no reviewer can be asked", builds: GOOD, reviews: () => picks(null) },
  { name: "money-spent", shows: "at most $0.03, which pays two builds and no review", builds: GOOD, limits: { maxUsd: 0.03 } },
  { name: "time-spent", shows: "the builds take all the time, so no review starts", builds: GOOD, buildMinutes: 70 },
  { name: "broken-start", shows: "the starting tree fails its own check", builds: GOOD, isStartBroken: true },
  { name: "restart", shows: "the stage is lost during the first review and started again", builds: GOOD, lostAt: [3] },
  { name: "lost-twice", shows: "the stage is lost twice", builds: GOOD, lostAt: [3, 5] },
  { name: "cancelled", shows: "the ticket is removed while it builds", builds: GOOD, removedAt: 1 },
  { name: "turned-off", shows: "the strategy is turned off while it builds", builds: GOOD, offAt: 1 },
];
