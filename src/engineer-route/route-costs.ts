/**
 * What a route costs, as a rung: the cost guard that reads the provider's routes against the fallback's over the last decisions and writes a failure-ledger event when they are dearer, and the ceiling a project's routes move up to.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { decisionsIn } from "../decisions/decision-provider.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { ROUTES } from "../project/project-config.ts";
import { jsonOrNothing } from "./route-shapes.ts";
import type { Diagnostic } from "../decisions/decision-provider.types.ts";
import type { Route, RouteDependencies } from "./route-shapes.types.ts";
import type { RouteCostReading } from "./route-costs.types.ts";

/**
 * What a route costs, as a RUNG and not as dollars: the cheapest first. The guard compares the provider's routes with the fallback's over the same rows, so only the order of the
 * rungs is claimed. The one number to tune, if a price reading ever says Haiku and Sonnet/medium are not one rung apart each.
 */
export const ROUTE_COST: Readonly<Record<Route, number>> = Object.freeze({ "haiku/high": 1, "sonnet/medium": 2, "sonnet/high": 3 });
/** The provider routes the guard reads before it says anything: the chairman's figure (#4764), the last 20 that carry the fallback's would-be route. */
export const GUARD_DECISIONS = 20;
/** The failure-ledger class key (an event kind, like `main-red`). */
export const ROUTE_COSTLIER_THAN_FALLBACK = "route-costlier-than-fallback";
/** The outcome line's `[fallback would be X]` stays last in the line, because {@link routeCostReading} anchors on it. */
const WOULD_BE = /^route (\S+)(?: window \d+k(?: \([^)]*\))?)? via jev .*\[fallback would be (\S+)\]$/;
const isRoute = (value: string): value is Route => Object.hasOwn(ROUTE_COST, value);

/**
 * THE GUARD, RUN AFTER A PROVIDER ROUTE IS LOGGED. Reads the decision log, and when the provider's last {@link GUARD_DECISIONS} routes averaged dearer than the fallback's it appends
 * a {@link ROUTE_COSTLIER_THAN_FALLBACK} event to the failure ledger beside the log (the same state directory). It NEVER throws: the route lowers cost and must not cost a start, and a
 * log or a ledger that cannot be used is reported on the diagnostic, so a guard that could not look is not read as a guard that found nothing.
 * @param dependencies the log path, the clock, the diagnostic and the reader
 */
export function guardRouteCost(dependencies: Pick<RouteDependencies, "logPath" | "now" | "diagnostic" | "read">): void {
  const { logPath, diagnostic = (line: string) => { process.stderr.write(`${line}\n`); } } = dependencies;
  if (logPath !== undefined) guardRouteCostOf(logPath, dependencies, diagnostic);
}

function guardRouteCostOf(logPath: string, dependencies: Pick<RouteDependencies, "now" | "read">, diagnostic: Diagnostic): void {
  try {
    recordRouteCost(logPath, dependencies, diagnostic);
  } catch (error) {
    diagnostic(`atomaut: engineer-route: the route-cost guard could not read the decision log (${Error.isError(error) ? error.message : String(error)})`);
  }
}

function recordRouteCost(logPath: string, dependencies: Pick<RouteDependencies, "now" | "read">, diagnostic: Diagnostic): void {
  const lines = String((dependencies.read ?? readFileSync)(logPath, "utf8")).split("\n").filter((line) => line !== "").map(jsonOrNothing);
  const now = (dependencies.now ?? Date.now)();
  const events = routeCostEvents(routeCostReading(lines), now);
  if (events.length > 0) recordFailures({ logPath: join(dirname(logPath), FAILURE_LEDGER_FILE), events, now, report: diagnostic });
}

/**
 * THE LEDGER EVENT, or none. The ref names the UTC day, because `recordFailures` skips a (key, ref) already logged for ever: a regression standing for a week is one line a day, and a
 * regression that was fixed and came back is a new one.
 * @param reading the guard's reading of the log
 * @param now the time, in milliseconds
 */
export function routeCostEvents(reading: RouteCostReading, now: number): FailureEvent[] {
  if (reading.kind !== "read" || !reading.costlier) return [];
  return [{ classKey: ROUTE_COSTLIER_THAN_FALLBACK, ref: `model-routing-vs-fallback@${new Date(now).toISOString().slice(0, 10)}` }];
}

/**
 * THE PROVIDER'S ROUTES AGAINST THE FALLBACK'S, over the last {@link GUARD_DECISIONS} `via jev` outcome lines that name the route the fallback would have taken (`[fallback would
 * be X]`). A line without it (written before #4764) is not a comparison and is not counted, so the guard cannot fire on a log that never carried one. `costlier` is a MEAN strictly
 * above: a provider that is dearer on some rows and cheaper on others is the provider working. The route must never cost more than the rule it replaced, so the guard reads the two over the same rows.
 * @param lines the decision log's lines, as values
 */
export function routeCostReading(lines: readonly unknown[]): RouteCostReading {
  const pairs = decisionsIn(lines).filter((d) => d.use === "model-routing")
    .flatMap(({ outcome }) => {
      const [, provider = "", fallback = ""] = WOULD_BE.exec(outcome) ?? [];
      return isRoute(provider) && isRoute(fallback) ? [[ROUTE_COST[provider], ROUTE_COST[fallback]] as const] : [];
    }).slice(-GUARD_DECISIONS);
  if (pairs.length < GUARD_DECISIONS) return { kind: "too-few", compared: pairs.length };
  const mean = (at: 0 | 1): number => pairs.reduce((sum, pair) => sum + pair[at], 0) / pairs.length;
  const [providerMean, fallbackMean] = [mean(0), mean(1)];
  return { kind: "read", compared: pairs.length, providerMean, fallbackMean, costlier: providerMean > fallbackMean };
}

/**
 * A route no cheaper than `route` that is configured: a composed route a project did not configure moves UP to the next one it did, never down. `sonnet/high` is always configured.
 * @param route the composed route
 * @param routes the routes the project configured
 */
export const atLeast = (route: Route, routes: readonly Route[]): Route => ROUTES.find((own) => routes.includes(own) && ROUTE_COST[own] >= ROUTE_COST[route]) ?? "sonnet/high";
