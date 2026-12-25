/**
 * The shapes a route is written in: the route and its row, the provider's answers and probabilities, the dependencies a route reads, and the row id and log-line helpers the route modules share.
 */
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { RouteName, RoutingDeclaration } from "../project/project-config.ts";
import type { TierProfile } from "../worker-profile.ts";

export type Route = RouteName;
/** `override` is a `tier:haiku` label deciding; `refused` is a row nothing may lower; `jev` is a provider's answers composed; `fallback` is the file-count rule. */
export type Via = "override" | "refused" | "jev" | "fallback";
export type RouteRow = {
  number: number;
  /** The tracker key of another tracker's row (`agent-org`); absent for the first tracker's. It spells the ledger id, so `agent-org#7` and a11ign's `#7` are two rows (a11ign/agent-org#756). */
  key?: string;
  title: string; labels: readonly string[]; body: string };
export type Routed = { route: Route; via: Via;
  /** THE REASON THE ROUTE WAS TAKEN, one text: the work tick's `routed ...` journal line and the decision log's outcome line (`route <route> via <via> (<why>)`) both print it. */ why: string;
  /** `null` is the ordinary Sonnet/high profile at the ordinary window, byte-identical to before. */ profile: TierProfile | null;
  /** WHY THE WINDOW IS WHAT IT IS (#4738), only when it is not simply the route's own: the Region's size, what the provider's answers did to it, or the ceiling that held it. Kept apart from `why`, which IS the reason a fallback was taken. */ windowWhy?: string;
  /** Why the provider did not decide this route (a fallback), or which questions' probabilities it did not give (a `jev` route held to what the rest compose); absent when it decided it. */ reason?: string;
  /** Only in `choice` mode (#4904): what the one route question said and why the route is the one that ran. Absent in `traits` mode, whose lines are unchanged. */ picked?: Picked };
/** The reason a route was taken, in `choice` mode: the {@link Via}s, plus the two ways a provider's pick is not taken. */
export type Because = Via | "low-confidence" | "invalid-option" | "haiku-default";
/** WHAT THE `route` QUESTION SAID (#4904): the pick (`null` for an answer that was not a configured route, or none asked), EVERY route's probability as given (`null` when none was), the reason, and the call's milliseconds. */
export type Picked = { pick: string | null; because: Because; probabilities: Readonly<Record<string, number>> | null; ms: number };
/** One answer per question; `null` is an answer that was not given: malformed, or under the confidence floor. The WINDOW reads these ({@link adjustWindow}); the route reads {@link Readings}. */
export type Answers = { mechanical: boolean | null; subsystems: boolean | null; debugging: boolean | null; score: number | null };
/**
 * WHAT {@link composeRoute} READS (#4875): the provider's probabilities. `null` is a distribution the provider did not give or that could not be read, which is "not given" and never
 * a probability of zero. The three yes/no questions are P(yes); `score` is P(level) for each level 1 to 5, keyed by the level.
 */
export type Readings = { mechanical: number | null; subsystems: number | null; debugging: number | null; score: Readonly<Record<string, number>> | null };

/** The dependencies a route is decided with: the decision's, plus the two a test or a caller may set. */
export type RouteDeps = DecisionDependencies & { /** For a test: the Haiku switch file. */ haikuSwitchPath?: string;
  /** For a test, or a caller that has read it: the project's `routing` block. Absent is the home project's declaration, and that unreadable is {@link ABSENT_ROUTING}. */ routing?: RoutingDeclaration };
/** What the provider answered, for the window only: the answers composed, and why each one that is `null` was not given. */
export type Provided = { answers: Answers; notGiven: Partial<Record<keyof Answers, string>> };
export type Verdict = { route: Route; via: Via; because: Because; why: string };
export type Chosen = { routed: Routed; /** The provider's answers, when it gave any: the window reads them too. */ provided: Provided | null; /** An earlier start's provider answer, reused (#4990). */ reused?: boolean };

export const ID_PREFIX = "row-";
/**
 * The decision log's id for a row: `row-<n>` for the first tracker's, `row-<key>-<n>` for another's -- the spelling its worker is named by.
 * @param row the row, read for its tracker key and its number
 * @param row.key the tracker key of another tracker's row, absent for the first tracker's
 * @param row.number the row's number
 */
export const idOf = ({ key, number }: Pick<RouteRow, "key" | "number">): string => `${ID_PREFIX}${key === undefined || key === "" ? "" : `${key}-`}${number}`;

/**
 * A log line as a value, or `undefined` for one that is not JSON (a half-written tail): `decisionsIn` skips it, so one bad line does not stop the count.
 * @param line one line of a log
 */
export function jsonOrNothing(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
