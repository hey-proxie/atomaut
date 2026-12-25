#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: dora -- the four DORA metrics, per repository, from the registry and GitHub (a11ign/a11ign#3135, ADR 0041 decision 7).
/**
 * This file imports nothing from the tool but the modules in `src/dora/` and `release-behind-main.ts`, so `org-retro.ts` can import it and the test can run it with injected readers and no network.
 */
import { UNKNOWN, NEVER_PUBLISHED, LOOKBACK_DAYS, MS_PER_DAY, MINUTES_PER_DAY } from "../dora/reading-rules.ts";
import type { Repository, Release, MergedPr, Readers, PromotionRecords, DeclaredClones } from "../dora/index.types.ts";
import { READ_TIMEOUT_MS, REPOSITORY_BUDGET_MS, attempt, timedOutCalls, withReadLimits } from "../dora/read-budget.ts";
import { githubReaders } from "../dora/github-readers.ts";
import { cloneReader, declaredClones } from "../dora/clone-ancestry.ts";
import { ancestryOf, fixingReleases } from "../dora/ancestry-history.ts";
import { isPublishingStraightToLatest, channelBlocks } from "../dora/promotion-waits.ts";
import { utcDate, fixesOf, oldestCommit, isRegressionInScope, timeToRestore, changeFailure, leadTime, deploymentFrequency } from "../dora/metric-measures.ts";
import { frequencyText, leadText, duration, promotionText, qualifiedText, failureText, restoreText } from "../dora/reading-text.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isShipped, noReleaseReason } from "../trunk/release-behind-main.ts";

export { UNKNOWN, NEVER_PUBLISHED, LOOKBACK_DAYS, MIN_RELEASES_FOR_A_RATE, FAILURE_FOLLOW_HOURS } from "../dora/reading-rules.ts";
export { READ_TIMEOUT_MS, REPOSITORY_BUDGET_MS } from "../dora/read-budget.ts";
export { isNameReservation, commitFromAttestations, npmReleasesFrom, tagReleasesFrom, promotionRecordsFrom, githubReaders } from "../dora/github-readers.ts";
export { waitOf, promotionTimeFrom } from "../dora/promotion-waits.ts";
export type { Repository, Release, MergedPr, Regression, Readers, ReleaseWindow, PromotionRecords, Range, DeclaredClones } from "../dora/index.types.ts";
export type { Context } from "../dora/ancestry-history.types.ts";
export type { Wait } from "../dora/promotion-waits.types.ts";
export type { CommitReaders } from "../dora/github-readers.types.ts";

/** The chairman's targets (#3911): a merge is on `next` in under 30 minutes, and a version is on `latest` in under 24 hours. */
const NEXT_TARGET_MINUTES = 30;
const LATEST_TARGET_MINUTES = MINUTES_PER_DAY;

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
 * The one npm package this repository's releases are read from, `null` for a tag repository. A release of another package in the same repository is not a deployment here, and several packages can publish together in one version pull request, so the declaration names the one read.
 * @param repository the declared repository, whose release kind says whether it has a package
 * @returns the npm package's name, or `null`
 */
const npmPackageOf = (repository: Repository): string | null => (repository.release.kind === "npm" ? repository.release.package : null);

export type DoraReport = ReturnType<typeof dora>;
export type RepositoryReading = DoraReport["repositories"][number];

/** @param n @returns {number | null} whole units, `null` staying `null` */
const whole = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : Math.round(n));

/**
 * Every metric: its id, which way is better, the block of a repository's reading it comes from, and how it prints. A block that is `null` is an
 * UNKNOWN metric; one with `undefinedBecause` is an UNDEFINED one; neither is a number. Every printed line ends with its direction.
 * `targetMinutes` is the chairman's target for a duration metric (`null`: none is set), printed beside the number.
 * @type {readonly { id: string, title: string, label: string, better: "lower" | "higher", block: "deploymentFrequency" | "leadTime" | "promotionLeadTime" | "qualified" | "changeFailure" | "restore",
 *   targetMinutes: number | null, of: (block: any) => number | null, text: (block: any) => string }[]}
 */
export const DORA_METRICS: readonly {
    id: string; title: string; label: string; better: "lower" | "higher"; block: "deploymentFrequency" | "leadTime" | "promotionLeadTime" | "qualified" | "changeFailure" | "restore";
    targetMinutes: number | null; of: (block: any) => number | null; text: (block: any) => string;
}[] = Object.freeze([
  { id: "deploymentFrequency", title: "Deployment frequency", label: "Deployment frequency (releases in 14 days)", better: "higher", block: "deploymentFrequency", targetMinutes: null, of: (b) => b.value, text: frequencyText },
  { id: "leadTimeMedianMinutes", title: "Lead time for changes", label: "Lead time for changes, median (minutes)", better: "lower", block: "leadTime", targetMinutes: NEXT_TARGET_MINUTES, of: (b) => whole(b.medianMinutes), text: leadText },
  { id: "leadTimeMaxMinutes", title: "Lead time for changes", label: "Lead time for changes, max (minutes)", better: "lower", block: "leadTime", targetMinutes: null, of: (b) => whole(b.maxMinutes), text: leadText },
  { id: "promotionLeadTimeMedianMinutes", title: "Lead time, next to latest", label: "Lead time next to latest, median (minutes)", better: "lower", block: "promotionLeadTime", targetMinutes: LATEST_TARGET_MINUTES, of: (b) => whole(b.medianMinutes), text: promotionText },
  { id: "qualifiedSharePercent", title: "Versions qualified", label: "Versions qualified (% of those published in 14 days)", better: "higher", block: "qualified", targetMinutes: null, of: (b) => b.value, text: qualifiedText },
  { id: "changeFailureRatePercent", title: "Change failure rate", label: "Change failure rate (%)", better: "lower", block: "changeFailure", targetMinutes: null, of: (b) => b.value, text: failureText },
  { id: "timeToRestoreMedianMinutes", title: "Time to restore", label: "Time to restore, median (minutes)", better: "lower", block: "restore", targetMinutes: null, of: (b) => whole(b.value), text: restoreText },
]);

/**
 * The id a repository's metric is trended under.
 * @param repo the repository's name
 * @param metricId the metric's id in `DORA_METRICS`
 */
export const doraNumberId = (repo: string, metricId: string) => `dora:${repo}:${metricId}`;

/**
 * The numbers the retrospective trends: one per repository per metric, `null` for UNKNOWN and for UNDEFINED alike (the declarations say which).
 * @param report @returns {Record<string, number | null>}
 */
export function doraNumbers(report: DoraReport | null | undefined): Record<string, number | null> {
  if (!report) return {};
  return Object.fromEntries(report.repositories.flatMap((reading) => DORA_METRICS.map((metric) => {
    const state = metricState(reading, metric);
    return [doraNumberId(reading.repo, metric.id), state.state === "value" ? state.value : null];
  })));
}

/**
 * `undefined` is a third state, not a failure: a metric with nothing to measure (no regression ever opened) is undefined, and is never printed as 0.
 * @param reading the repository's reading
 * @param metric the metric to read from it
 */
export function metricState(reading: RepositoryReading, metric: (typeof DORA_METRICS)[number]): { state: "value"; value: number | null; } | { state: "undefined" | "unknown"; reason: string; } {
  const block = (reading as any)[metric.block];
  if (block === undefined) return { state: "unknown", reason: "this reading was taken before the metric existed" };
  if (block === null) return { state: "unknown", reason: reading.reason ?? reading.reasons[metric.block] ?? "its source could not be read" };
  if (block.undefinedBecause !== null) return { state: "undefined", reason: block.undefinedBecause };
  return { state: "value", value: metric.of(block) };
}

/**
 * The same numbers as `org-retro.ts`'s `NUMBERS` rows, for the repositories declared TODAY, plus whether the metric is `undefined` today.
 * @param report the report whose repositories are listed
 */
export function doraDeclarations(report: DoraReport | null | undefined): { id: string; label: string; better: "lower" | "higher"; undefinedToday: boolean; }[] {
  if (!report) return [];
  return report.repositories.flatMap((reading) => DORA_METRICS.map((metric) => ({
    id: doraNumberId(reading.repo, metric.id), label: `${reading.repo}: ${metric.label}`, better: metric.better, undefinedToday: metricState(reading, metric).state === "undefined",
  })));
}

/** One line per BLOCK: lead time's median and maximum are one sentence, so the table's second row of a block prints nothing. */
const PRINTED = DORA_METRICS.filter((metric, index) => DORA_METRICS.findIndex((first) => first.block === metric.block) === index);

/** @param metric @returns {string} ` (target under 30m)` beside the title, and nothing for a metric with no target */
const targetNote = (metric: (typeof DORA_METRICS)[number]): string => (metric.targetMinutes === null ? "" : ` (target under ${duration(metric.targetMinutes)})`);

/**
 * The command's entry. The repositories come from the home project's declaration, because `agent-org` names no project: which repositories are read, and where each is read, come from `.agent-org/project.json` (field `dora`).
 */
async function main() {
  const { refuseUnknownFlags, flagValue } = await import("../lib/cli-flags.ts");
  refuseUnknownFlags(["--now"], { entry: import.meta.url, command: "atomaut dora" });
  const nowFlag = flagValue(process.argv, "now");
  const now = nowFlag === undefined ? Date.now() : Date.parse(nowFlag);
  if (!Number.isFinite(now)) {
    process.stderr.write(`dora: --now=${nowFlag} is not a date this can read.\n`);
    process.exit(2);
  }
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  process.stdout.write(`${renderDora(readDora({ repositories: homeProjectDeclaration().dora, now })).join("\n")}\n`);
}

/**
 * THE READING FOR TODAY: every declared repository, through the real readers. THE ONE CALL `org-retro.ts` makes.
 * @param options the repositories, the time and the readers
 * @param options.repositories the declared repositories to read
 * @param options.now the time the window ends, in ms
 * @param options.readers the readers that fetch each source, the GitHub ones by default
 */
export function readDora({ repositories, now, readers = githubReaders }: { repositories: Repository[]; now: number; readers?: Readers; }) {
  return dora({ repositories, readers, now });
}

/**
 * THE FUNCTION: the four metrics for every declared repository, so all of them are on the page every day and an empty one is visible as empty.
 * Every number is read from where the world keeps it, never from the org's own ledger, which can report a good day while nothing shipped.
 * @param options the repositories, the readers and the time
 * @param options.repositories the declared repositories to read
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 */
export function dora({ repositories, readers, now }: { repositories: Repository[]; readers: Readers; now: number; }) {
  return doraReport({ readings: repositories.map((repository) => readRepository({ repository, readers, now })), now });
}

/**
 * The report of readings already taken, in the order the repositories are declared. THE ONE PLACE a report is assembled, so a resumed read and a whole one agree.
 * @param options the readings and the time
 * @param options.readings the readings already taken
 * @param options.now the time the report is dated, in ms
 */
export function doraReport({ readings, now }: { readings: ReturnType<typeof measureRepository>[]; now: number; }) {
  return { date: utcDate(now), now, repositories: readings };
}

/**
 * ONE repository's four metrics. Each block is `null` when ITS sources were refused (with the reason in `reasons`), so a refused regression list does
 * not hide a deployment frequency that was read, and none of them is ever a 0 made of an absence.
 * @param repository the repository to measure
 * @param readers the readers that fetch each source
 * @param options the time the window ends, and where each repository is cloned
 * @param options.now the time the window ends, in ms
 * @param options.clones where each repository is cloned
 */
export function measureRepository(repository: Repository, readers: Readers, options: { now: number; clones?: DeclaredClones; }) {
  const { now, clones = { clones: {} } } = options;
  const windowStart = now - LOOKBACK_DAYS * MS_PER_DAY;
  const clone = cloneReader({ repository, clones });
  const sources = readSources({ repository, readers, windowStart, clone });
  if ("refusal" in sources) return unknownRepository(repository, sources.refusal);
  const scope = readScope({ repository, readers, windowStart, clone, sources });
  const measures = measureScope({ repository, readers, now, windowStart, scope });
  return readingOf({ repository, scope, measures, windowStart, now });
}

function readScope({ repository, readers, windowStart, clone, sources }: { repository: Repository; readers: Readers; windowStart: number; clone: ReturnType<typeof cloneReader>; sources: { releases: (Release & { at: number; })[]; merged: MergedPr[] | null; }; }) {
  const { releases, merged } = sources;
  const releasable = merged === null ? null : merged.filter((pr) => (releases.length === 0 || Date.parse(pr.mergedAt) >= windowStart) && isReleasable(pr, repository));
  const regressions = attempt(() => readers.regressions(repository, { since: new Date(windowStart).toISOString() }));
  const inScope = regressions === null ? null : regressions.filter((regression) => isRegressionInScope(regression, windowStart));
  const ancestry = ancestryOf({ repository, readers, releases, clone, base: oldestCommit({ releasable: releasable ?? [], regressions: inScope ?? [] }) });
  return { noReleaseYet: releases.length === 0, releases, releasable, inScope, ancestry, context: { releases, windowStart, contains: ancestry.contains, inHistory: ancestry.inHistory } };
}

function measureScope({ repository, readers, now, windowStart, scope }: { repository: Repository; readers: Readers; now: number; windowStart: number; scope: ReturnType<typeof readScope>; }) {
  const frequency = deploymentFrequency({ releases: scope.releases, releasable: scope.releasable, now });
  const lead = scope.releasable === null ? { block: null, reason: "its merged pull requests could not be read" } : leadTime({ releasable: scope.releasable, context: scope.context, now });
  lead.reason = namingTheLimit(lead.reason);
  const fixing = scope.inScope === null ? { rows: null, reason: "its regression rows could not be read" } : fixingReleases({ regressions: scope.inScope, context: scope.context });
  fixing.reason = namingTheLimit(fixing.reason);
  const channel = channelBlocksOf({ repository, readers, windowStart, versions: frequency.releases, now });
  return { frequency, lead, fixing, channel, fixes: fixesOf(fixing.rows), reasons: namedReasons({ lead: lead.reason, channel: channel.reason, fixing: fixing.reason }) };
}

function readingOf({ repository, scope, measures, windowStart, now }: { repository: Repository; scope: ReturnType<typeof readScope>; measures: ReturnType<typeof measureScope>; windowStart: number; now: number; }) {
  const { frequency, lead, fixing, channel, fixes, reasons } = measures;
  return {
    repo: repository.repo, npmPackage: npmPackageOf(repository), status: scope.noReleaseYet ? ("no release yet" as const) : ("read" as const), reason: null,
    deploymentFrequency: frequency, leadTime: (lead.block as any), promotionLeadTime: (channel.promotionLeadTime as any), qualified: (channel.qualified as any),
    oldestUnreleasedMinutes: (lead.block as any)?.oldestUnreleasedMinutes ?? null,
    changeFailure: fixing.rows === null ? null : changeFailure({ inWindow: frequency.releases, fixes }),
    restore: fixing.rows === null ? null : timeToRestore({ rows: fixing.rows, windowStart, now }),
    reasons: (reasons as Record<string, string>),
    ancestry: scope.ancestry.source(),
  };
}

/** The three readings of a repository whose refusals the report names, each `null` when that reading was taken. */
type RepositoryReadings = { lead: string | null; channel: string | null; fixing: string | null; };

/**
 * The named refusals of the readings that could not be taken, each naming the source that failed; a reading that was taken contributes no reason.
 * @param reading the three readings' reasons: `lead`, `channel` and `fixing`, each `null` when that reading was taken
 */
function namedReasons(reading: RepositoryReadings): Record<string, string> {
  const { lead, channel, fixing } = reading;
  return {
    ...(lead === null ? {} : { leadTime: lead }),
    ...(channel === null ? {} : { promotionLeadTime: channel, qualified: channel }),
    ...(fixing === null ? {} : { changeFailure: fixing, restore: fixing }),
  };
}

/**
 * @param repository the repository that could not be measured
 * @param reason why it could not be measured
 */
function unknownRepository(repository: Repository, reason: string) {
  return { repo: repository.repo, npmPackage: npmPackageOf(repository), status: ("unknown" as const), reason, oldestUnreleasedMinutes: null, deploymentFrequency: null, leadTime: null, promotionLeadTime: null, qualified: null, changeFailure: null, restore: null,
    reasons: ({} as Record<string, string>), ancestry: (null as string | null) };
}

/**
 * The channel readings of a repository: the dist-tags are asked FIRST, and a package with no `next` is not asked where `latest` moved (a paginated read of its Releases that
 * could only be thrown away).
 * @param options the repository and the readings it is read with
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.windowStart the start of the window, in ms
 * @param options.versions the releases published in the window
 * @param options.now the time the window ends, in ms
 */
function channelBlocksOf({ repository, readers, windowStart, versions, now }: { repository: Repository; readers: Readers; windowStart: number; versions: (Release & { at: number; })[]; now: number; }) {
  const tags = readDistTags({ repository, readers, versions });
  const decided = tags === null || isPublishingStraightToLatest(tags);
  return channelBlocks({ repository, versions, tags, now, records: decided ? null : readPromotions({ repository, readers, windowStart, versions }) });
}

/**
 * Where `latest` moved, read only for an npm repository that published a version in the window (a tag repository has no channels, and an empty window has nothing to
 * ask about), so the ordinary reading pays no call for it. `null` for a reader that is absent or refused: nothing was read.
 * @param input @returns {PromotionRecords | null}
 * @param input.repository the Repository
 * @param input.readers the Readers
 * @param input.windowStart the number
 * @param input.versions the list of Release
 */
function readPromotions({ repository, readers, windowStart, versions }: { repository: Repository; readers: Readers; windowStart: number; versions: Release[]; }): PromotionRecords | null {
  if (repository.release.kind !== "npm" || versions.length === 0) return null;
  const { promotions } = readers;
  return promotions === undefined ? null : attempt(() => promotions(repository, { since: new Date(windowStart).toISOString() }));
}

/**
 * The npm package's dist-tags, read only for an npm repository that published a version in the window. `undefined` when nothing was asked (a tag repository, an empty
 * window, a reader that is absent), `null` for a read that was refused: the two never share a value.
 * @param input @returns {Record<string, string> | null | undefined}
 * @param input.repository the Repository
 * @param input.readers the Readers
 * @param input.versions the list of Release
 */
function readDistTags({ repository, readers, versions }: { repository: Repository; readers: Readers; versions: Release[]; }): Record<string, string> | null | undefined {
  const { distTags } = readers;
  if (repository.release.kind !== "npm" || versions.length === 0 || distTags === undefined) return undefined;
  return attempt(() => distTags(repository));
}

/**
 * A refusal says so when the TIME LIMIT is what ended a read of this repository: taken the moment a metric is refused, so a limit that was hit only after it does
 * not rewrite it, and a `compare` that was refused for any other reason still reads as it always did. Without it the report blamed an ancestry for a budget (#3910).
 * @param reason @returns {string | null}
 */
function namingTheLimit(reason: string | null): string | null {
  const [first] = timedOutCalls();
  return reason === null || first === undefined ? reason : `${reason} (${first})`;
}

/**
 * The two reads every metric stands on, or WHY the repository is unknown. No release and no merged pull request is `no release yet`, as the row that
 * declared the repository promised: the page shows it as unfinished. It is the readers' contract that makes that safe: a read that FAILED throws or
 * answers `null`, and `[]` is only a read that found nothing.
 * @param options the repository, its readers, the start of the window and its clone
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.clone the clone reader for the repository
 */
function readSources({ repository, readers, windowStart, clone }: { repository: Repository; readers: Readers; windowStart: number; clone: ReturnType<typeof cloneReader>; }): { refusal: string; } | { releases: (Release & { at: number; })[]; merged: MergedPr[] | null; } {
  const listed = readReleases({ repository, readers, windowStart, clone });
  if (listed === null) return { refusal: "its releases could not be read" };
  const releases = ordered(listed);
  if (releases === null) return { refusal: "a release has no publish time that can be read" };
  const merged = attempt(() => readers.mergedPrs(repository, { since: releases.length === 0 ? null : new Date(windowStart).toISOString() }));
  if (releases.length === 0 && merged === null) return { refusal: "it has no release and its merged pull requests could not be read" };
  return { releases, merged };
}

/**
 * Releases ordered by publish time, or `null` when any release has no readable time (an order cannot be trusted).
 * @param releases @returns {(Release & { at: number })[] | null}
 */
function ordered(releases: Release[]): (Release & { at: number; })[] | null {
  const stamped = releases.map((release) => ({ ...release, at: Date.parse(release.publishedAt) }));
  return stamped.some((release) => Number.isNaN(release.at)) ? null : stamped.sort((a, b) => a.at - b.at);
}

/**
 * The releases, `[]` when the declared npm package was never published (the registry's 404), or `null` when the read was refused. A 404 is told from a
 * network error by the reader's `NEVER_PUBLISHED` code, and only an npm repository can have one: a tag repository's 404 is a refusal like any other.
 * @param input @returns {Release[] | null}
 * @param input.repository the Repository
 * @param input.readers the Readers
 * @param input.windowStart the number
 * @param input.clone the ReturnType
 */
function readReleases({ repository, readers, windowStart, clone }: { repository: Repository; readers: Readers; windowStart: number; clone: ReturnType<typeof cloneReader>; }): Release[] | null {
  try {
    return readers.releases(repository, { since: new Date(windowStart).toISOString(), tagCommit: clone.tagCommit });
  } catch (err: any) {
    return err?.code === NEVER_PUBLISHED && repository.release.kind === "npm" ? [] : null;
  }
}

/**
 * ONE repository's reading, the unit the gate keeps as it goes (#3736). NEVER THROWS: a repository whose measure throws is `unknown` with the first line of why.
 * Every child it starts is bounded (`timeoutMs` each, `repositoryMs` for the repository), and an `unknown` that a bound caused names the call that hit it.
 * `clones` is where each repository is cloned (the host's declaration by default): ancestry is read from there first (#4690).
 * @param options the repository and the reading's settings
 * @param options.repository the repository to read
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 * @param options.limits the timeouts, in ms, for one read and for the repository
 * @param options.limits.timeoutMs the longest one read may run
 * @param options.limits.repositoryMs the longest the repository's reads may take in total
 * @param options.clones where each repository is cloned
 */
export function readRepository({ repository, readers = githubReaders, now, limits = {}, clones = declaredClones() }: { repository: Repository; readers?: Readers; now: number; limits?: { timeoutMs?: number; repositoryMs?: number; }; clones?: DeclaredClones; }) {
  return withReadLimits({ timeoutMs: limits.timeoutMs ?? READ_TIMEOUT_MS, deadlineAt: Date.now() + (limits.repositoryMs ?? REPOSITORY_BUDGET_MS) }, () => namedByLimit(measureOrUnknown({ repository, readers, now, clones })));
}

function namedByLimit(reading: ReturnType<typeof measureOrUnknown>): ReturnType<typeof measureOrUnknown> {
  const [first] = timedOutCalls();
  return reading.status === "unknown" && first !== undefined ? { ...reading, reason: `${reading.reason} (${first})` } : reading;
}

/**
 * @param input the repository, its readers, the time and where it is cloned
 * @param input.repository the repository to measure
 * @param input.readers the readers that fetch each source
 * @param input.now the time the window ends, in ms
 * @param input.clones where each repository is cloned
 * @returns the reading, or `unknown` with the reason when the measure threw
 */
function measureOrUnknown({ repository, readers, now, clones }: { repository: Repository; readers: Readers; now: number; clones: DeclaredClones; }): ReturnType<typeof measureRepository> {
  try {
    return measureRepository(repository, readers, { now: now, clones: clones });
  } catch (err: any) {
    return unknownRepository(repository, `the measurement failed (${String(err?.message ?? err).split("\n")[0]})`);
  }
}

/**
 * The DORA block as the text `ceo` is handed and posts on #928.
 * @param report @returns {string[]}
 */
export function renderDora(report: DoraReport): string[] {
  const head = `DORA ${report.date} -- the four metrics per repository, from the registry and GitHub, last ${LOOKBACK_DAYS} days (an unreadable source is "${UNKNOWN}", an empty one "undefined", neither is 0)`;
  if (report.repositories.length === 0) return [head, "- no repository is declared (`dora` in .agent-org/project.json is empty)"];
  return [head, ...packagesLine(report), ...report.repositories.flatMap(repositoryLines)];
}

/** @param reading @returns {string[]} */
function repositoryLines(reading: RepositoryReading): string[] {
  if (reading.status === "unknown") return [`- ${reading.repo}: ${UNKNOWN} -- ${reading.reason}. Not 0: nothing was measured.`];
  const age = reading.oldestUnreleasedMinutes === null ? "" : `; oldest unreleased merge is ${duration(reading.oldestUnreleasedMinutes)} old`;
  const lines = [reading.status === "no release yet" ? `- ${reading.repo}: no release yet${age}` : `- ${reading.repo}:`];
  const ancestry: string | null | undefined = (reading as { ancestry?: string | null }).ancestry;
  if (typeof ancestry === "string" && ancestry.startsWith("github compare")) lines.push(`  Ancestry read from ${ancestry}`);
  return [...lines, ...PRINTED.map((metric) => metricLine(reading, metric))];
}

/**
 * @param reading the repository's reading
 * @param metric the metric to print
 */
const metricLine = (reading: RepositoryReading, metric: (typeof DORA_METRICS)[number]): string => {
  const state = metricState(reading, metric);
  const body = state.state === "value" ? metric.text((reading as any)[metric.block]) : `${state.state} -- ${state.reason}`;
  return `    ${metric.title}${targetNote(metric)}: ${body} (${metric.better} is better)`;
};

/**
 * Which npm package each npm repository's releases are read from: ONE, so a release of another package in it is not counted, and the page says so
 * rather than leaving a reader to assume every package is. A report cached before this field existed names none, and prints no line.
 * @param report @returns {string[]}
 */
function packagesLine(report: DoraReport): string[] {
  const read = report.repositories.flatMap((reading) => (reading.npmPackage ? [`${reading.repo} reads \`${reading.npmPackage}\``] : []));
  return read.length === 0 ? [] : [`- npm releases are read from ONE package per repository (a release of another is not a deployment here): ${read.join("; ")}`];
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main().catch((err: any) => {
    process.stderr.write(`dora: ${String(err?.message ?? err)}\n`);
    process.exit(1);
  });
}
