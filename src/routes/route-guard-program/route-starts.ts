/**
 * THE ROUTE OF A ROW IS THE DECISION LOG'S, NOT A LABEL. `haiku-tier-report.ts` tells Haiku from "others" by the `tier:haiku` label a human puts on a row, which a provider-routed start never carries,
 * and it cannot tell Sonnet/medium from Sonnet/high at all. The route is on the outcome line `engineer-route.ts` writes (`route <route> window <w> via <via> (...)`), joined to the row by the decision's
 * `id` (`row-<n>`, or `row-<key>-<n>` for another tracker's row, agent-org#756). A ROW ROUTED MORE THAN ONCE COUNTS UNDER ITS LAST ROUTE: that is the one whose worker built it. The starts reading counts
 * the route LINES, which is what the row's open-check counts.
 *
 * ONLY THE PROVIDER'S ROUTES (`via jev`) ARE COMPARED. A fallback is the Region's file count, a refusal and an override are a rule and a human; none of them is a start the thresholds below decided, so
 * a Sonnet/medium that the fallback chose could not be repaired by raising a constant and would blur the one comparison this guard makes: the provider's lower tiers against the provider's Sonnet/high.
 */
import type { LogLineFields, RoutedStart, RouteShares, RouteStart, StartCounts, Window } from "../route-guard.types.ts";

export const ROUTES = Object.freeze(["haiku/high", "sonnet/medium", "sonnet/high"] as const);
export type Route = (typeof ROUTES)[number];

const ROW_ID = /^row-(?:(.+)-)?(\d+)$/;
const ROUTE_LINE = /^route (\S+) window \S+(?: \(.*?\))? via (\S+)/;
const isRoute = (value: string): value is Route => (ROUTES as readonly string[]).includes(value);

/** A row's identity across trackers: `agent-org#7` and the first tracker's `#7` are two rows. `row` is the row's number and `tracker` the key of another tracker, absent for the first tracker's. */
const rowKey = ({ row, tracker = "" }: Pick<RouteStart, "row" | "tracker">): string => `${tracker}#${row}`;

const isInWindow = (start: RouteStart, { now, windowMs }: Window): boolean => start.at >= now - windowMs && start.at <= now;

/** The rows the provider routed in the window, each under its LAST route line (a row routed twice is one row); a row whose last line is not the provider's, or names no route this reading knows, is not one. `lines` is the decision log and `window` the span read. */
export function providerRoutedRows(lines: readonly unknown[], window: Window): RoutedStart[] {
  const last = new Map<string, RouteStart>();
  const inWindowStarts = routeStartsIn(lines).filter((s) => isInWindow(s, window));
  for (const start of inWindowStarts) last.set(rowKey(start), start);
  return last.values().filter((start): start is RoutedStart => start.via === "jev" && isRoute(start.route)).toArray();
}

/**
 * Every `model-routing` outcome line that names a route, for a row, in file order, at the outcome line's own time. A line that is not a route (`merged-first-pass`, `window too small`, a request
 * line) is not a start. Read here and not through `decision-provider.ts`'s `decisionsIn`, which resolves the host's checkout on import: this reading needs no pairing of requests to outcomes. `lines` is the decision log, read one line at a time.
 */
export function routeStartsIn(lines: readonly unknown[]): RouteStart[] {
  const starts: RouteStart[] = [];
  for (const line of lines as LogLineFields[]) {
    const start = startOf(line);
    if (start !== undefined) starts.push(start);
  }
  return starts;
}

/**
 * The route start a log line is, or `undefined` when it names no route of a row.
 * @param line one decision-log line, as its fields
 */
function startOf(line: LogLineFields): RouteStart | undefined {
  if (line?.use !== "model-routing") return undefined;
  if (typeof line.id !== "string" || typeof line.outcome !== "string" || typeof line.at !== "number") return undefined;
  const id = ROW_ID.exec(line.id);
  const route = id === null ? null : ROUTE_LINE.exec(line.outcome);
  if (id === null || route === null) return undefined;
  return { row: Number(id[2]), ...(id[1] !== undefined && { tracker: id[1] }), at: line.at, route: route[1], via: route[2] };
}

/** THE STARTS BY ROUTE over the trailing window: the provider's by route and share, the fallback, refused and override starts counted apart. `lines` is the decision log and `window` the span read. */
export function routeShares(lines: readonly unknown[], window: Window): RouteShares {
  const read = routeStartsIn(lines).filter((start) => isInWindow(start, window));
  const { provider, apart } = countStarts(read);
  const providerStarts = ROUTES.reduce((sum, route) => sum + provider[route], 0);
  const shares = providerStarts === 0 ? null : (Object.fromEntries(ROUTES.map((route) => [route, provider[route] / providerStarts])) as Record<Route, number>);
  return { since: window.now - window.windowMs, until: window.now, starts: read.length, rows: new Set(read.map(rowKey)).size,
    otherTracker: read.filter((start) => start.tracker !== undefined).length, providerStarts, provider, shares, apart };
}

/** The ways a start the provider did not decide was decided. */
const APART_VIAS = Object.freeze(["fallback", "refused", "override"] as const);
const isApartVia = (via: string): via is (typeof APART_VIAS)[number] => (APART_VIAS as readonly string[]).includes(via);

function countStarts(read: readonly RouteStart[]): StartCounts {
  const provider: Record<Route, number> = { "haiku/high": 0, "sonnet/medium": 0, "sonnet/high": 0 };
  const apart = { fallback: 0, refused: 0, override: 0, unrecognised: 0 };
  for (const { via, route } of read) {
    if (via === "jev" && isRoute(route)) provider[route] += 1;
    else if (isApartVia(via)) apart[via] += 1;
    else apart.unrecognised += 1;
  }
  return { provider, apart };
}
