/**
 * The landing rule (HEY-643), the only thing that lets a commit land. It takes an identity, and holds it against the code host as it is now: any other base, head or order is another commit, which needs its own pass. PURE.
 */
import { candidateId, pullOf } from "./candidate.ts";
import { landedNumbers } from "./groups.ts";
import type { Candidate, Facts, LandingRule } from "./simulator.types.ts";
import { hasPass, resultsOf } from "./verdict.ts";

export const landingRefusal: LandingRule = (id, facts) => {
  const candidate = candidateNamed(facts, id);
  if (candidate === null) return "no run of it is recorded";
  const pulls = candidate.members.map(({ number }) => pullOf(facts.world, number));
  if (candidateId(facts.world.bases[candidate.target], pulls.map(({ head }) => head)) !== id) return "the base or a head has changed";
  if (pulls.some(({ head, approvedHead }) => approvedHead !== head)) return "an approval is not for the head";
  const results = resultsOf(facts.log, id);
  if (facts.required.some((cell) => !hasPass(results, cell))) return "not every required check passed on every platform";
  return isInOrder(facts, candidate) ? null : "a change it depends on is not under it";
};

/** The candidate a run recorded in `log` names `id`, or null. PURE. */
export function candidateNamed({ log }: Pick<Facts, "log">, id: string): Candidate | null {
  const run = log.findLast((entry) => entry.kind === "run" && entry.candidate.id === id);
  return run?.kind === "run" ? run.candidate : null;
}

/** Whether every change of `candidate` has what it depends on landed in `world`, or ahead of it in the candidate. PURE. */
function isInOrder({ world }: Facts, candidate: Candidate): boolean {
  const under = landedNumbers(world);
  return candidate.members.every(({ number }) => {
    const isMet = pullOf(world, number).after.every((other) => under.has(other));
    under.add(number);
    return isMet;
  });
}
