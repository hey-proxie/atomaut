import type { RouteName } from "./routing-reading.ts";

/** What the router tells the provider about one route (TypeSafe's Choice option: `what`, `not_for`, signals and examples). Strings only: the router adds the structure. */
export type RouteGuidance = { what: string, signals: string[], notFor: string, examples: string[] };

/** `choice` asks the provider ONE question whose options are the routes; `traits` asks the four questions and composes them (today's rule). */
export type RoutingQuestion = "choice" | "traits";

/** The routing block of a declaration, as it is read: the question, the routes, the guidance, and the thresholds. */
export type RoutingDeclaration = {
  question: RoutingQuestion,
  routes: RouteName[],
  /** Guidance this project WRITES for a route; a route with none uses the router's own. */
  guidance: Partial<Record<RouteName, RouteGuidance>>,
  /** A pick CHEAPER than the fallback stands at this probability or more... */
  cheaperMinP: number,
  /** ...and one DEARER than the fallback needs this one. A cheap pick is the cheaper one to be wrong about, because a wrong Haiku start moves up one rung (#4630). */
  dearerMinP: number,
  /** The P a Sonnet pick must reach to veto Haiku on a Tests-first row (a11ign#5110). Read between 0.5 and 0.99: under 0.5 the veto is the default, and above 0.99 it is one in name only. */
  sonnetVetoMinP: number,
};
