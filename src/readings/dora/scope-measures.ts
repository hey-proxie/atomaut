/** What one repository's scope holds (releases, releasable changes, regressions, ancestry, channels) and what is measured over it. */
import { ancestryOf, fixingReleases } from "../../dora/ancestry-history.ts";
import type { MergedPr, Repository } from "../../dora/index.types.ts";
import { deploymentFrequency, fixesOf, isRegressionInScope as regressionInScope, leadTime, oldestCommit } from "../../dora/metric-measures.ts";
import { channelBlocks, isPublishingStraightToLatest } from "../../dora/promotion-waits.ts";
import { attempt, timedOutCalls } from "../../dora/read-budget.ts";
import { factOf, isUnreadable } from "../../lib/unreadable.ts";
import { isShipped, noReleaseReason } from "../../trunk/release-behind-main.ts";
import type { ChannelBlocksInput, MeasureScopeInput, ReadDistributionTagsInput, ReadPromotionsInput, ReadScopeInput, RepositoryReadings } from "../dora.types.ts";

/** `gh pr list --json files` returns the first 100: a pull request showing that many may have touched more, so it is treated as releasable. */
const FILES_PAGE = 100;

/**
 * The same definition `release-behind-main.ts` uses (`isShipped`, imported and not copied): a test file or a changeset under a releasable path is not a releasable change, and a
 * `no-release:` reason in the body (when the reader supplied it) says nothing was owed. A truncated file list cannot show the change was NOT releasable, so it counts.
 * @param pr the merged pull request to judge
 * @param repository the repository it merged into
 * @returns whether the change is releasable
 */
const isReleasable = (pr: MergedPr, repository: Repository): boolean => {
  if (pr.body && noReleaseReason(pr.body) !== null) return false;
  return pr.paths === null || pr.paths.length >= FILES_PAGE || pr.paths.some((path) => isShipped(path, repository.releasablePaths));
};

/**
 * What one repository's scope is read as: its releases, its merged changes that are releasable, its regressions in the window and its ancestry.
 * @param options the repository, its readers, the window's start, its clone reader and the sources already read
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.clone the clone reader of the repository
 * @param options.sources the releases and merged pull requests already read
 */
export function readScope({ repository, readers, windowStart, clone, sources }: ReadScopeInput) {
  const { releases, merged } = sources;
  const releasable = merged === null ? null : merged.filter((pr) => (releases.length === 0 || Date.parse(pr.mergedAt) >= windowStart) && isReleasable(pr, repository));
  const regressions = attempt(() => readers.regressions(repository, { since: new Date(windowStart).toISOString() }));
  const inScope = regressions === null ? null : regressions.filter((regression) => regressionInScope(regression, windowStart));
  const ancestry = ancestryOf({ repository, readers, releases, clone, base: oldestCommit({ releasable: releasable ?? [], regressions: inScope ?? [] }) });
  return { noReleaseYet: releases.length === 0, releases, releasable, inScope, ancestry, context: { releases, windowStart, contains: ancestry.contains, inHistory: ancestry.inHistory } };
}

/**
 * The measures of one repository's scope: its deployment frequency, lead time, fixing releases, channel readings and the named reasons for what was refused.
 * @param options the repository, its readers, the time, the window's start and its scope
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 * @param options.windowStart the start of the window, in ms
 * @param options.scope the repository's releases, changes and regressions
 */
export function measureScope({ repository, readers, now, windowStart, scope }: MeasureScopeInput) {
  const frequency = deploymentFrequency({ releases: scope.releases, releasable: scope.releasable, now });
  const lead = scope.releasable === null ? { block: null, reason: "its merged pull requests could not be read" } : leadTime({ releasable: scope.releasable, context: scope.context, now });
  lead.reason = namingTheLimit(lead.reason);
  const fixing = scope.inScope === null ? { rows: null, reason: "its regression rows could not be read" } : fixingReleases({ regressions: scope.inScope, context: scope.context });
  fixing.reason = namingTheLimit(fixing.reason);
  const channel = channelBlocksOf({ repository, readers, windowStart, versions: frequency.releases, now });
  return { frequency, lead, fixing, channel, fixes: fixesOf(fixing.rows), reasons: namedReasons({ lead: lead.reason, channel: channel.reason, fixing: fixing.reason }) };
}

/**
 * The channel readings of a repository: the dist-tags are asked FIRST, and a package with no `next` is not asked where `latest` moved (a paginated read of its Releases that
 * could only be thrown away).
 * @param options the repository, its readers, the window's start, its versions and the time
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.versions the releases published in the window
 * @param options.now the time the window ends, in ms
 */
function channelBlocksOf({ repository, readers, windowStart, versions, now }: ChannelBlocksInput) {
  const tags = readDistributionTags({ repository, readers, versions });
  const decided = isUnreadable(tags) || isPublishingStraightToLatest(tags);
  return channelBlocks({ repository, versions, tags, now, records: decided ? null : readPromotions({ repository, readers, windowStart, versions }) });
}

/**
 * Where `latest` moved, read only for an npm repository that published a version in the window (a tag repository has no channels, and an empty window has nothing to
 * ask about), so the ordinary reading pays no call for it. `null` for a reader that is absent or refused: nothing was read.
 * @param options the repository, its readers, the window's start and its versions
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.versions the releases published in the window
 */
function readPromotions({ repository, readers, windowStart, versions }: ReadPromotionsInput) {
  if (repository.release.kind !== "npm" || versions.length === 0) return null;
  const { promotions } = readers;
  return promotions === undefined ? null : attempt(() => promotions(repository, { since: new Date(windowStart).toISOString() }));
}

/**
 * The npm package's dist-tags, read only for an npm repository that published a version in the window. `undefined` when nothing was asked (a tag repository, an empty
 * window, a reader that is absent), `null` for a read that was refused: the two never share a value.
 * @param options the repository, its readers and its versions
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.versions the releases published in the window
 */
function readDistributionTags({ repository, readers, versions }: ReadDistributionTagsInput) {
  const { distTags } = readers;
  if (distTags === undefined || versions.length === 0 || repository.release.kind !== "npm") return undefined;
  return factOf(attempt(() => distTags(repository)), `the dist-tags of ${repository.release.package}`);
}

/**
 * A refusal says so when the TIME LIMIT is what ended a read of this repository: taken the moment a metric is refused, so a limit that was hit only after it does
 * not rewrite it, and a `compare` that was refused for any other reason still reads as it always did. Without it the report blamed an ancestry for a budget (#3910).
 * @param reason the reason a metric was refused, or `null`
 */
function namingTheLimit(reason: string | null): string | null {
  const [first] = timedOutCalls();
  return reason === null || first === undefined ? reason : `${reason} (${first})`;
}

/**
 * The named refusals of the readings that could not be taken, each naming the source that failed; a reading that was taken contributes no reason.
 * @param reading the three readings' reasons: `lead`, `channel` and `fixing`, each `null` when that reading was taken
 */
function namedReasons(reading: RepositoryReadings): Record<string, string> {
  const { lead, channel, fixing } = reading;
  return {
    ...(lead !== null && { leadTime: lead }),
    ...(channel !== null && { promotionLeadTime: channel, qualified: channel }),
    ...(fixing !== null && { changeFailure: fixing, restore: fixing }),
  };
}
