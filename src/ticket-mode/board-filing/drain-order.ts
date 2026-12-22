// @ts-check
/**
 * The order held filings are filed in (HEY-265): what a person released first, then the most serious, then the oldest. PURE.
 *
 * The tiers are strict: age never lifts docs above a defect. A finding its worker did not mark ranks between the defects and the follow-ups, since it may be a defect, and marking one is still what puts it first. What waits behind a
 * long queue is said by `needs_attention`'s backlog item (`src/mcp/attention/findings-backlog.ts`), not lifted.
 */

/** What a worker marks a finding as, in `found-on-path.json`. */
export const SEVERITIES = ["defect", "silent-failure", "follow-up", "docs"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The tier of each severity, the first filed first: a defect and a silent failure share one. */
const TIERS: Readonly<Record<Severity, number>> = { defect: 0, "silent-failure": 0, "follow-up": 2, docs: 3 };
/** The tier of a finding nobody marked. */
const UNMARKED_TIER = 1;

/** What the order reads of a filing or a group of them: whether a person released it, its severity when it is marked, and since when it has waited. */
export type Drainable = Readonly<{ released: boolean; severity?: Severity; since: number }>;

/**
 * Whether `value` is one of the {@link SEVERITIES}. PURE.
 * @param value what a file holds as a severity
 */
export const isSeverity = (value: unknown): value is Severity => (SEVERITIES as readonly unknown[]).includes(value);

/**
 * The tier `severity` is filed in, from 0. PURE.
 * @param severity a filing's severity, or undefined when nobody marked it
 */
const tierOf = (severity: Severity | undefined): number => (severity === undefined ? UNMARKED_TIER : TIERS[severity]);

/**
 * The most serious of `severities`, which a group is filed by; undefined when that is a filing nobody marked. PURE.
 * @param severities the severity of each member, at least one
 */
export const mostSerious = (severities: readonly (Severity | undefined)[]): Severity | undefined => severities.reduce((best, each) => (tierOf(each) < tierOf(best) ? each : best));

/**
 * `filings` in the order they are filed: released first, then by severity, then the oldest first. Filings equal in all three keep their order. PURE.
 * @param filings the filings, or groups of them
 */
export const inDrainOrder = <Each extends Drainable>(filings: readonly Each[]): Each[] =>
  [...filings].sort((a, b) => Number(b.released) - Number(a.released) || tierOf(a.severity) - tierOf(b.severity) || a.since - b.since);
