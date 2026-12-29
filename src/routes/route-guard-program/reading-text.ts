/** The readings as lines, and as the day's short post. PURE. */
import type { FormatRouteGuardInput, GuardVerdict, RouteShares, TierReading } from "../route-guard.types.ts";
import { BASELINE, PERCENT, ROUTE_FIRST_PASS_GAP_POINTS } from "./first-pass-guard.ts";
import { ROUTES } from "./route-starts.ts";

const MINUTE_LENGTH = 16;

const percent = (share: number): string => `${Math.round(share * PERCENT)}%`;
const minute = (at: number): string => `${new Date(at).toISOString().slice(0, MINUTE_LENGTH)}Z`;

const NOTHING_ASKED = "Told, not asked: nothing here needs an answer.";

/** One short text per day, the same shape on a quiet day. Every `?` is removed at the end: this is an announcement and must ask nothing, whatever a row's route text carries. `reading` is what `formatRouteGuard` renders. */
export function renderRouteGuardPost(reading: Parameters<typeof formatRouteGuard>[0]): string {
  return `${formatRouteGuard(reading)}\n${NOTHING_ASKED}`.replaceAll("?", "");
}

/** BOTH READINGS as lines. `results === null` is a reading whose rows could not be read (no store, no `gh`): it says so and shows no first-pass figure it did not see. `shares`, `tiers`, `verdicts` and `minRows` are the reading, and `unread` says why the first-pass figure was not read. */
export function formatRouteGuard({ shares, tiers, verdicts, minRows, unread }: FormatRouteGuardInput): string {
  const firstPass = unread === undefined
    ? [...ROUTES.map((route) => tierText(tiers[route])), `Guard (a tier is read at ${minRows} merged rows or more; over the line is more than ${ROUTE_FIRST_PASS_GAP_POINTS} points under ${BASELINE}):`, ...verdicts.map(verdictText)]
    : [`  NOT READ: ${unread}`];
  return [...sharesText(shares), "First-pass merge by route, rows the provider routed in the window (a pull request merged with no CHANGES_REQUESTED review):", ...firstPass].join("\n");
}

function sharesText(reading: RouteShares): string[] {
  const { providerStarts, provider, shares, apart } = reading;
  const split = shares === null ? "the provider decided none" : ROUTES.map((route) => `${route} ${provider[route]} (${percent(shares[route])})`).join(", ");
  const other = Object.entries(apart).filter(([, n]) => n > 0).map(([how, n]) => `${how} ${n}`);
  return [`Engineer starts by route, ${minute(reading.since)} to ${minute(reading.until)}: ${reading.starts} route lines on ${reading.rows} rows${reading.otherTracker === 0 ? "" : `; ${reading.otherTracker} of the lines are another tracker's rows`}.`,
    `  the provider's routes (via jev), ${providerStarts}: ${split}`,
    `  not the provider's: ${other.length === 0 ? "none" : other.join(", ")}`];
}

function tierText(tier: TierReading): string {
  const rate = tier.merged === 0 ? "none merged" : `${tier.firstPass} of ${tier.merged} merged first pass (${percent(tier.firstPass / tier.merged)})`;
  return `  ${tier.route}: ${tier.routed} routed, ${rate}; ${tier.closedUnmerged} closed with no merged pull request, ${tier.unresolved} unresolved, ${tier.open} still open${tier.otherTracker === 0 ? "" : `; ${tier.otherTracker} of another tracker's rows not read`}`;
}

function verdictText(verdict: GuardVerdict): string {
  if (verdict.state === "not-readable") return `  ${verdict.route}: not readable -- ${verdict.why}`;
  const gap = `${verdict.gapPoints.toFixed(0)} points under ${BASELINE}`;
  return verdict.state === "ok" ? `  ${verdict.route}: ok, ${gap} (the line is more than ${ROUTE_FIRST_PASS_GAP_POINTS})`
    : `  ${verdict.route}: OVER THE LINE, ${gap}`;
}
