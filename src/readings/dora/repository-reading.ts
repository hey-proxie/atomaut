/** ONE repository's reading: bounded in time, never throwing, and each metric unknown only for the source that refused. */
import { cloneReader, declaredClones } from "../../dora/clone-ancestry.ts";
import { githubReaders } from "../../dora/github-readers.ts";
import type { Readers, Repository } from "../../dora/index.types.ts";
import { changeFailure, timeToRestore } from "../../dora/metric-measures.ts";
import { READ_TIMEOUT_MS, REPOSITORY_BUDGET_MS, timedOutCalls, withReadLimits } from "../../dora/read-budget.ts";
import { LOOKBACK_DAYS, MS_PER_DAY } from "../../dora/reading-rules.ts";
import { messageOf } from "../../lib/attempt.ts";
import type { MeasuredReading, MeasureOptions, MeasureOrUnknownInput, ReadingOfInput, ReadRepositoryInput, RepositoryReadings } from "../dora.types.ts";
import { npmPackageOf } from "./npm-package.ts";
import { measureScope, readScope } from "./scope-measures.ts";
import { readSources } from "./source-reads.ts";

/**
 * ONE repository's reading, the unit the gate keeps as it goes (#3736). NEVER THROWS: a repository whose measure throws is `unknown` with the first line of why.
 * Every child it starts is bounded (`timeoutMs` each, `repositoryMs` for the repository), and an `unknown` that a bound caused names the call that hit it.
 * `clones` is where each repository is cloned (the host's declaration by default): ancestry is read from there first (#4690).
 * @param options the repository, the readers, the time, the limits and where it is cloned
 * @param options.repository the repository to read
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 * @param options.limits the timeouts, in ms, for one read and for the repository
 * @param options.clones where each repository is cloned
 */
export function readRepository({ repository, readers = githubReaders, now, limits = {}, clones = declaredClones() }: ReadRepositoryInput) {
  return withReadLimits({ timeoutMs: limits.timeoutMs ?? READ_TIMEOUT_MS, deadlineAt: Date.now() + (limits.repositoryMs ?? REPOSITORY_BUDGET_MS) }, () => namedByLimit(measureOrUnknown({ repository, readers, now, clones })));
}

function namedByLimit(reading: MeasuredReading): MeasuredReading {
  const [first] = timedOutCalls();
  return first !== undefined && reading.status === "unknown" ? { ...reading, reason: `${reading.reason} (${first})` } : reading;
}

/**
 * @param options the repository, its readers, the time and where it is cloned
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.now the time the window ends, in ms
 * @param options.clones where each repository is cloned
 * @returns the reading, or `unknown` with the reason when the measure threw
 */
function measureOrUnknown({ repository, readers, now, clones }: MeasureOrUnknownInput): MeasuredReading {
  try {
    return measureRepository(repository, readers, { now, clones });
  } catch (error) {
    return unknownRepository(repository, `the measurement failed (${messageOf(error).split("\n", 1)[0]})`);
  }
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
export function measureRepository(repository: Repository, readers: Readers, options: MeasureOptions) {
  const { now, clones = { clones: {} } } = options;
  const windowStart = now - LOOKBACK_DAYS * MS_PER_DAY;
  const clone = cloneReader({ repository, clones });
  const sources = readSources({ repository, readers, windowStart, clone });
  if ("refusal" in sources) return unknownRepository(repository, sources.refusal);
  const scope = readScope({ repository, readers, windowStart, clone, sources });
  const measures = measureScope({ repository, readers, now, windowStart, scope });
  return readingOf({ repository, scope, measures, windowStart, now });
}

function readingOf({ repository, scope, measures, windowStart, now }: ReadingOfInput) {
  const { frequency, lead, fixing, channel, fixes, reasons } = measures;
  return {
    repo: repository.repo, npmPackage: npmPackageOf(repository), status: scope.noReleaseYet ? ("no release yet" as const) : ("read" as const), reason: null,
    deploymentFrequency: frequency, leadTime: lead.block, promotionLeadTime: channel.promotionLeadTime, qualified: channel.qualified,
    oldestUnreleasedMinutes: lead.block?.oldestUnreleasedMinutes ?? null,
    changeFailure: fixing.rows === null ? null : changeFailure({ inWindow: frequency.releases, fixes }),
    restore: fixing.rows === null ? null : timeToRestore({ rows: fixing.rows, windowStart, now }),
    reasons: (reasons as Record<string, string>),
    ancestry: scope.ancestry.source(),
  };
}

/**
 * The named refusals of the readings that could not be taken, each naming the source that failed; a reading that was taken contributes no reason.
 * @param reading the three readings' reasons: `lead`, `channel` and `fixing`, each `null` when that reading was taken
 */
export function namedReasons(reading: RepositoryReadings): Record<string, string> {
  const { lead, channel, fixing } = reading;
  return {
    ...(lead !== null && { leadTime: lead }),
    ...(channel !== null && { promotionLeadTime: channel, qualified: channel }),
    ...(fixing !== null && { changeFailure: fixing, restore: fixing }),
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
