/**
 * How long each version waited between `next` and `latest`, read from the promotion records in its GitHub Release notes.
 */
import { LOOKBACK_DAYS, MIN_RELEASES_FOR_A_RATE, MS_PER_MINUTE, PERCENT } from "./reading-rules.ts";
import type { Repository, Release, PromotionRecords } from "./reading-shapes.ts";
import { median } from "./median-of.ts";

/**
 * The line a promotion leaves in its Release's notes: written by the code repository's `release.yml` (`promotion-record`) and read by `scripts/release-promote.mjs`, which this leaf
 * cannot import. `dora-channels.test.ts` pins it against the line the workflow prints, so a change to one side that misses the other is a red test and not a silent `unknown`.
 */
const PROMOTION_LINE = /^Promoted to latest: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z) \(qualification read on [0-9a-f]{40}\)$/m;
/** A plain version, the only shape `versionOrder` orders: a pre-release is not guessed at. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * How long a version waited between `next` and `latest`: to the promotion when it has one, else to now (`unpromoted`, the one genuinely waiting). A version never
 * promoted that `latest` has moved past is `superseded`: it was never going to be promoted, so it is no wait at any age (#1669). `unknown` when the record cannot say which.
 */
export type Wait = { id: string, state: "promoted" | "unpromoted", minutes: number } | { id: string, state: "superseded" } | { id: string, state: "unknown", why: string };

/** @param why @returns {{ promotionLeadTime: object, qualified: object, reason: null }} both readings undefined, for a reason that is an answer */
export const channelsUndefined = (why: string): { promotionLeadTime: object; qualified: object; reason: null; } => ({ promotionLeadTime: { undefinedBecause: why }, qualified: { undefinedBecause: why }, reason: null });

/** @param tags @returns {boolean} the dist-tags were READ and name no `next`; `undefined` (not asked) is not that answer */
export const publishesStraightToLatest = (tags: Record<string, string> | undefined): boolean => tags !== undefined && typeof tags.next !== "string";

/**
 * The two channel readings of the versions published in the window. ONE version whose record cannot be read leaves BOTH `unknown` (the lead time's rule too): a figure over
 * the versions that happened to be readable would read well because the unreadable ones were the slow ones.
 * A package whose dist-tags carry no `next` publishes straight to `latest`: there is nothing to wait on and no promotion to record, so both are `undefined` (an answer), never
 * `unknown` (a source that could not be read). `tags` is `null` when the registry would not say, which is NOT evidence that there is no channel.
 * @param options the channel inputs
 * @param options.repository the repository
 * @param options.versions the releases published in the window, each with its time in ms
 * @param options.tags the dist-tags, `null` when the registry would not say
 * @param options.records the promotion records, `null` when they could not be read
 * @param options.now the time the window ends, in ms
 */
export function channelBlocks({ repository, versions, tags, records, now }: { repository: Repository; versions: (Release & { at: number; })[]; tags?: Record<string, string> | null; records: PromotionRecords | null; now: number; }): { promotionLeadTime: object | null; qualified: object | null; reason: string | null; } {
  if (repository.release.kind !== "npm") return channelsUndefined("its releases are tags, not npm versions: it has no channels");
  if (versions.length === 0) return channelsUndefined(`no version published in the last ${LOOKBACK_DAYS} days`);
  if (tags === null) return { promotionLeadTime: null, qualified: null, reason: `the dist-tags of ${repository.release.package} could not be read from the registry` };
  if (publishesStraightToLatest(tags)) return channelsUndefined("its releases publish straight to `latest`: it has no `next` channel");
  if (records === null) return { promotionLeadTime: null, qualified: null, reason: "its promotion records could not be read" };
  const waits = versions.map((release) => waitOf({ release, records, now }));
  const unknown = waits.filter((wait): wait is Extract<Wait, { state: "unknown"; }> => wait.state === "unknown");
  if (unknown.length > 0) return unreadableRecords(unknown);
  return { promotionLeadTime: promotionLeadTime(waits), qualified: qualifiedShare(waits), reason: null };
}

/**
 * The channel readings of a window in which some version's promotion record cannot be read: both `unknown`, and named.
 * @param unknown the versions whose record cannot be read
 */
function unreadableRecords(unknown: Extract<Wait, { state: "unknown"; }>[]): { promotionLeadTime: null; qualified: null; reason: string; } {
  const [first] = unknown;
  return { promotionLeadTime: null, qualified: null, reason: `the promotion record of ${first.id} cannot be read (${first.why})${unknown.length > 1 ? `, and ${unknown.length - 1} more` : ""}` };
}

/**
 * The share of the window's versions that `latest` has pointed at, flagged as a count below `MIN_RELEASES_FOR_A_RATE` versions, as the failure rate is.
 * @param waits the versions of the window
 * @returns the share of them `latest` has pointed at
 */
function qualifiedShare(waits: Wait[]): object {
  const qualified = waits.filter((wait) => wait.state === "promoted").length;
  return { value: Math.round((PERCENT * qualified) / waits.length), qualified, published: waits.length, fewVersions: waits.length < MIN_RELEASES_FOR_A_RATE, undefinedBecause: null };
}

/**
 * The registry's `time` map records a version's publish, not when a dist-tag moved, so the lead time to `latest` is read from the promotion record: a version is promoted when its GitHub Release notes carry the `Promoted to latest:` line, read without a token. One never promoted is counted at its current age, and one `latest` has moved past is `superseded`.
 * @param waits the versions of the window
 * @returns `next` -> `latest`: the median and maximum over the promoted and the waiting (the waiting at their current age), the waiting counted apart, and the
 * superseded counted apart and in neither (#1669). Nothing to measure is `undefined` with the reason, never a 0 or a `-Infinity` maximum.
 */
function promotionLeadTime(waits: Wait[]): object {
  const minutes = waits.flatMap((wait) => (wait.state === "promoted" || wait.state === "unpromoted" ? [wait.minutes] : []));
  const unpromoted = waits.flatMap((wait) => (wait.state === "unpromoted" ? [wait.minutes] : []));
  const superseded = waits.filter((wait) => wait.state === "superseded").length;
  return { medianMinutes: median(minutes), maxMinutes: minutes.length === 0 ? null : Math.max(...minutes), versions: waits.length, unpromoted: unpromoted.length, superseded,
    oldestUnpromotedMinutes: unpromoted.length === 0 ? null : Math.max(...unpromoted),
    undefinedBecause: minutes.length === 0 ? "every version in the window was overtaken by `latest`: none is promoted or waiting, so there is no wait to measure" : null };
}

/**
 * The wait of ONE version. Exported so the superseded rule is read where it is written, and tested without a whole repository around it.
 * @param input @returns {Wait}
 * @param input.release the release
 * @param input.records the PromotionRecords
 * @param input.now the number
 */
export function waitOf({ release, records, now }: { release: Release & { at: number; }; records: PromotionRecords; now: number; }): Wait {
  const { id } = release;
  if (!Object.hasOwn(records.notes, id)) return { id, state: "unknown", why: "it has no GitHub Release to read a promotion record from" };
  const promotedAt = promotionTimeFrom(records.notes[id]);
  if (promotedAt === null) return unpromotedWait({ release, records, now });
  const minutes = (Date.parse(promotedAt) - release.at) / MS_PER_MINUTE;
  return minutes < 0 ? { id, state: "unknown", why: "its record says `latest` moved before it was published" } : { id, state: "promoted", minutes };
}

/**
 * The wait of a version whose record names no promotion time: waiting, superseded, or unknown.
 * @param options the release, its records and the time
 * @param options.release the release
 * @param options.records the PromotionRecords
 * @param options.now the time the reading is taken, in ms
 */
function unpromotedWait({ release, records, now }: { release: Release & { at: number; }; records: PromotionRecords; now: number; }): Wait {
  const { id } = release;
  if (id === records.latest) return { id, state: "unknown", why: "`latest` names it and its Release records no time" };
  const order = records.latest === null ? 1 : versionOrder(id, records.latest);
  if (order === null) return { id, state: "unknown", why: `its version or the version \`latest\` names (${records.latest}) is not a plain MAJOR.MINOR.PATCH` };
  return order < 0 ? { id, state: "superseded" } : { id, state: "unpromoted", minutes: (now - release.at) / MS_PER_MINUTE };
}

/**
 * When `latest` moved, from a Release's notes: the time of its `Promoted to latest:` line, `null` when it has none.
 * @param body @returns {string | null}
 */
export function promotionTimeFrom(body: string): string | null {
  return PROMOTION_LINE.exec(body)?.[1] ?? null;
}

/**
 * Which of two versions is the older, in version order (`1.9.0` before `1.10.0`, which the text of the two does not say). `null` when either is not a plain
 * `MAJOR.MINOR.PATCH`: a reader that cannot order two ids says so, and never guesses at a pre-release.
 * @param first a version id
 * @param second the version to compare it with
 * @returns `-1`, `0` or `1` by version order, `null` when either is not a plain version
 */
function versionOrder(first: string, second: string): number | null {
  const firstMatch = VERSION.exec(first);
  const secondMatch = VERSION.exec(second);
  if (firstMatch === null || secondMatch === null) return null;
  for (let part = 1; part <= 3; part += 1) {
    const difference = Number(firstMatch[part]) - Number(secondMatch[part]);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}
