/**
 * The route the provider picks, read against the fallback: the one route question and its guidance, the Tests-first default and its veto, the threshold a pick must reach, the project's `routing` block, and the bracket the pick writes on the route's line.
 */
import { readFileSync } from "node:fs";
import type { Answer, Question } from "../decisions/decision-provider.types.ts";
import { readSwitches } from "../decisions/decision-provider.ts";
import { ABSENT_ROUTING, homeProjectDeclaration, type RoutingDeclaration } from "../project/project-config.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";
import { ROUTE_DATA } from "./route-criteria.ts";
import { ROUTE_COST } from "./route-costs.ts";
import { PROBABILITY_PLACES, showProbability } from "./route-probabilities.ts";
import type { Because, Picked, Route, RouteDependencies, Verdict } from "./route-shapes.types.ts";
import type { PickedOutcome, ThresholdRule } from "./route-pick.types.ts";

const ROUTE_INSTRUCTIONS = "Pick the cheapest route that finishes this row in one pass, with no move up to a stronger route afterwards. When unsure between two, pick the dearer: a row that moves up costs more than one that started there.";
/** The key in `.agent-org/decisions.json` that makes a Tests-first row Haiku's unless the provider vetoes. */
const HAIKU_DEFAULT_SWITCH = "routing.haikuDefault";
/** A Haiku worker is moved to a fresh Sonnet session after this many distinct red heads of its pull request ("tests still failing after 3 fix attempts"); `engineer-escalation.ts`'s own cap is 2. */
export const HAIKU_DEFAULT_CI_FAILURES = 3;

/**
 * The flag's reading from `.agent-org/decisions.json`; an unreadable file is OFF, which is what the route was before.
 * @param dependencies where the switches come from
 */
export function isHaikuDefaultOn(dependencies: Pick<RouteDependencies, "switches" | "switchesPath" | "diagnostic" | "state" | "read">): boolean {
  const switches = dependencies.switches ?? (dependencies.switchesPath === undefined ? {} : readSwitches(dependencies.switchesPath, { diagnostic: dependencies.diagnostic ?? printDiagnostic, state: dependencies.state ?? processState, read: dependencies.read ?? readFileSync }));
  return (switches as Record<string, boolean | undefined>)[HAIKU_DEFAULT_SWITCH] === true;
}

/**
 * THE VETO, PURE (a11ign#5110): on a Tests-first row Haiku is the route unless the provider picked a CONFIGURED Sonnet route at P >= `routing.sonnetVetoMinP`. A pick that is Haiku, a
 * Sonnet pick under the bar, and no pick at all are each Haiku, and each says which. `null` is a project that did not configure Haiku: it has nothing to default to. The spec decides more
 * than the model, so a row with a test is Haiku's by default and the provider is only a veto.
 * @param answer the provider's answer to the route question, or `null` when there is none
 * @param routing the configured routes and the Sonnet veto bar
 */
export function haikuDefaultVerdict(answer: Answer | null, routing: Pick<RoutingDeclaration, "routes" | "sonnetVetoMinP">): Verdict | null {
  if (!routing.routes.includes("haiku/high")) return null;
  const pick = answer?.confidence === undefined ? null : String(answer.value) as Route;
  const probability = pick === null || answer?.probabilities === undefined ? null : Number((answer.probabilities[pick] ?? 0).toFixed(PROBABILITY_PLACES));
  const isSonnetVetoed = pick !== null && probability !== null && pick !== "haiku/high" && routing.routes.includes(pick) && probability >= routing.sonnetVetoMinP;
  if (isSonnetVetoed) {
    return { route: pick, via: "jev", because: "jev", why: `the provider vetoed Haiku: it picked ${pick} at P=${showProbability(probability)} (a veto needs P >= ${routing.sonnetVetoMinP})` };
  }
  const said = pick === null ? "the provider gave no usable pick" : `the provider picked ${pick}${probability === null ? " with no probabilities" : ` at P=${showProbability(probability)}`}`;
  return { route: "haiku/high", via: "jev", because: "haiku-default", why: `a Tests-first row is Haiku's unless the provider picks Sonnet at P >= ${routing.sonnetVetoMinP}; ${said}` };
}

/**
 * THE PROVIDER'S PICK AGAINST THE FALLBACK, PURE (#4904). A pick that is not a configured route is `invalid-option`. A pick that IS the fallback stands, since nothing moves. A pick CHEAPER
 * than the fallback needs P >= `cheaperMinP` and a DEARER one P >= `dearerMinP`; short of it the route is the fallback, `low-confidence`. A pick with no distribution has no probability to
 * read, which is not a probability of zero but is never enough to move a route either. The two thresholds are uneven because a wrong cheap start costs one move up, and a wrong dear
 * one costs the row's whole price.
 * @param answer the provider's pick
 * @param fallback the row's fallback route
 * @param routing the configured routes and the two thresholds
 */
export function acceptPick(answer: Answer, fallback: Route, routing: Pick<RoutingDeclaration, "routes" | "cheaperMinP" | "dearerMinP">): Verdict {
  const taken = (because: Because, why: string): Verdict => ({ route: fallback, via: "fallback", because, why });
  const pick = answer.value as Route;
  if (answer.confidence === undefined || !routing.routes.includes(pick)) return taken("invalid-option", "the provider's answer was not one of the configured routes");
  if (answer.probabilities === undefined) return taken("low-confidence", `the provider picked ${pick} and gave no probabilities, so no threshold can be read`);
  const probability = Number((answer.probabilities[pick] ?? 0).toFixed(PROBABILITY_PLACES));
  if (pick === fallback) return { route: pick, via: "jev", because: "jev", why: `the provider picked ${pick} at P=${showProbability(probability)}, the route the fallback takes` };
  const { needed, rule } = thresholdOf(pick, fallback, routing);
  if (probability < needed) return taken("low-confidence", `the provider picked ${pick} at P=${showProbability(probability)}, under it: ${rule}`);
  return { route: pick, via: "jev", because: "jev", why: `the provider picked ${pick} at P=${showProbability(probability)} (${rule})` };
}

function thresholdOf(pick: Route, fallback: Route, routing: Pick<RoutingDeclaration, "cheaperMinP" | "dearerMinP">): ThresholdRule {
  const isCheaper = ROUTE_COST[pick] < ROUTE_COST[fallback];
  const needed = isCheaper ? routing.cheaperMinP : routing.dearerMinP;
  return { needed, rule: `a pick ${isCheaper ? "cheaper" : "dearer"} than the fallback ${fallback} needs P >= ${needed}` };
}

/**
 * The project's `routing` block: the caller's, else the home declaration's. A declaration that cannot be read routes as before, and says so: the route lowers cost and must not cost a start.
 * @param dependencies the caller's `routing` block and diagnostic, when given
 */
export function routingOf(dependencies: Pick<RouteDependencies, "routing" | "diagnostic">): RoutingDeclaration {
  return dependencies.routing === undefined ? declaredRouting(dependencies.diagnostic) : dependencies.routing;
}

function declaredRouting(diagnostic: RouteDependencies["diagnostic"]): RoutingDeclaration {
  try {
    return homeProjectDeclaration().routing;
  } catch (error) {
    (diagnostic ?? printDiagnostic)(`atomaut: engineer-route: the project declaration could not be read (${Error.isError(error) ? error.message : String(error)}), so the route is composed as before`);
    return ABSENT_ROUTING;
  }
}

/**
 * THE ONE QUESTION (#4904): a `choice` whose options are the configured routes, each carrying its guidance. `fallback` is the row's own {@link fallbackRoute}, which is what `decide` hands
 * back for an answer it could not read. `minConfidence: 0` because the floor is not this question's gate: {@link acceptPick} reads the pick's own probability against the two thresholds,
 * and a floor that replaced the pick would hide the probability the log must keep.
 * @param routing the configured routes and their guidance
 * @param fallback the row's fallback route
 */
export function routeQuestion(routing: Pick<RoutingDeclaration, "routes" | "guidance">, fallback: Route): Question {
  const criteria = Object.fromEntries(routing.routes.map((route) => {
    const { what, signals, notFor, examples } = routing.guidance[route] ?? ROUTE_DATA[route];
    return [route, { what, signals: [...signals], not_for: notFor, examples: [...examples] }];
  }));
  return { type: "choice", criteria, fallback, minConfidence: 0, instructions: ROUTE_INSTRUCTIONS };
}

/**
 * The route question's bracket, `[pick <route|none>; ran <route>; because <why>; P <route>=<p> ...|not given; <n>ms]`: what the route question said and what ran. {@link pickedOf} is its
 * one reader, so a replay of past decisions against new thresholds reads the text the writer wrote. The REQUEST line keeps the provider's whole `answers` too.
 */
const PICKED_LINE = /\[pick (\S+); ran (\S+); because (\S+); P (.*?); (\d+)ms\]/;

export function pickedText(ran: Route, { pick, because, probabilities, ms }: Picked): string {
  const given = probabilities === null ? "not given" : Object.entries(probabilities).map(([route, p]) => `${route}=${showProbability(p)}`).join(" ");
  return `[pick ${pick === null ? "none" : pick}; ran ${ran}; because ${because}; P ${given}; ${Math.round(ms)}ms]`;
}

/**
 * The route question's bracket out of an outcome line, or `null` for a line that has none (a `traits` line, or one written before #4904).
 * @param outcome an outcome line of the decision log
 */
export function pickedOf(outcome: string): PickedOutcome | null {
  const [, pick, ran, because, given, ms] = PICKED_LINE.exec(outcome) ?? [];
  if (ran === undefined) return null;
  const probabilities = given === "not given" ? null : Object.fromEntries(given.split(" ").map((entry) => {
    const [route, share] = entry.split("=", 2);
    return [route, Number(share)];
  }));
  return { pick: pick === "none" ? null : pick, ran, because: because as Because, probabilities, ms: Number(ms) };
}
