/**
 * The profiles a route starts with: the Sonnet/medium profile, the Haiku profile read through the code `tier:haiku` uses, and the helpers that keep a route's reason and its picked answer on it.
 */
import { homeProjectDeclaration } from "../project/project-config.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, haikuTierProfile, HAIKU_TIER_LABEL, type TierProfile } from "../worker-profile.ts";
import type { Chosen, Routed, RouteRow } from "./route-shapes.ts";

const MEDIUM_EFFORT = "medium";
export const SONNET_MEDIUM: TierProfile = Object.freeze({ kind: "claude", model: "sonnet", effort: MEDIUM_EFFORT, autocompactWindow: AUTOCOMPACT_WINDOW_TOKENS,
  why: "a small row with a command Acceptance (" + homeProjectDeclaration().tracker[0].repo + "#4629): medium effort is enough to build it" });

type HaikuAsk = { profile: TierProfile } | { refused: string };

/**
 * Haiku's profile through the code `tier:haiku` uses, so its switch and its refusals are not restated here.
 * @param row the row being routed
 * @param switchPath the Haiku switch file, when one is set
 */
export function haikuProfileOf(row: RouteRow, switchPath: string | undefined): HaikuAsk {
  let refused = "no reason was logged";
  const profile = haikuTierProfile({ number: row.number, labels: [...row.labels, HAIKU_TIER_LABEL], body: row.body }, { switchPath, log: (line) => { refused = line.replace(/^.*gets the ordinary profile: /, ""); } });
  return profile === null ? { refused } : { profile };
}

/**
 * A route the provider did not decide: its `why` IS the reason it did not (the switch off, the API's status, a timeout, an answer under the floor), so a fallback is never silent.
 * @param routed the route the provider did not decide
 * @param reason why it did not
 */
export const withReason = (routed: Routed, reason: string): Routed => ({ ...routed, reason, why: reason });

/**
 * A `choice` decision's line always says why: the reasons that asked nobody (a label, a refusal, no provider) are the `via` itself, with nothing picked and nothing spent.
 * @param chosen the route taken, before its pick is written
 */
export const withPicked = (chosen: Chosen): Chosen => (chosen.routed.picked !== undefined ? chosen
  : { ...chosen, routed: { ...chosen.routed, picked: { pick: null, because: chosen.routed.via, probabilities: null, ms: 0 } } });
