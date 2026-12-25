/**
 * The labels that name a route, the route a row's labels name among the configured ones, and the refusals that keep a row from any route cheaper than its own.
 */
import { LANE_PREFIX, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { HAIKU_TIER_LABEL } from "../worker-profile.ts";
import { ROUTE_COST } from "./route-costs.ts";
import { acceptanceCommands, regionEntries } from "./route-row-reading.ts";
import type { Route, RouteRow } from "./route-shapes.types.ts";
import type { LabelledRouteInput } from "../routes/engineer-route.types.ts";

/**
 * The labels that name a route: `tier:haiku` is `haiku/high`'s since #4629, and `tier:<model>-<effort>` is every route's (#4904).
 * @param route the route the labels name
 */
const labelsOf = (route: Route): string[] => [...(route === "haiku/high" ? [HAIKU_TIER_LABEL] : []), `tier:${route.replace("/", "-")}`];

/**
 * The route a row's labels name among the CONFIGURED ones. Two labels name the dearer: a label never lowers a row below what another one asks.
 * @param labels the row's labels
 * @param routes the routes the project configured
 */
export function labelledRoute(labels: readonly string[], routes: readonly Route[]): LabelledRouteInput | null {
  const named = routes.flatMap((route) => labelsOf(route).filter((label) => labels.includes(label)).map((label) => ({ route, label })));
  return named.toSorted((a, b) => ROUTE_COST[b.route] - ROUTE_COST[a.route])[0] ?? null;
}

/**
 * Why NO route may lower this row, or `null`. The same refusals `tier:haiku` has: a route lowers cost and never what a row is allowed to touch.
 * @param row the row whose labels, Region and Acceptance are read
 */
export function whyHeld(row: RouteRow): string | null {
  const refusing = [`${LANE_PREFIX}ceo`, NEEDS_CHAIRMAN_LABEL].find((label) => row.labels.includes(label));
  if (refusing !== undefined) return `the row carries ${refusing}`;
  if (regionEntries(row.body).some((entry) => entry.includes(".github/workflows/"))) return "its Region names .github/workflows/";
  if (acceptanceCommands(row.body) === null) return "it has no Acceptance command";
  return null;
}
