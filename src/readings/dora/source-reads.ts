/** The two reads every metric stands on, a repository's releases and merged pull requests, or why the repository is unknown. */
import type { Release } from "../../dora/index.types.ts";
import { attempt } from "../../dora/read-budget.ts";
import type { Thrown } from "../../dora/read-budget.types.ts";
import { NEVER_PUBLISHED } from "../../dora/reading-rules.ts";
import { isShaped } from "../../lib/shaped.ts";
import type { ReadReleasesInput, ReadSourcesInput, SourcesOutcome, StampedRelease } from "../dora.types.ts";

/**
 * The two reads every metric stands on, or WHY the repository is unknown. No release and no merged pull request is `no release yet`, as the row that
 * declared the repository promised: the page shows it as unfinished. It is the readers' contract that makes that safe: a read that FAILED throws or
 * answers `null`, and `[]` is only a read that found nothing.
 * @param options the repository, its readers, the start of the window and its clone reader
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.clone the clone reader of the repository
 */
export function readSources({ repository, readers, windowStart, clone }: ReadSourcesInput): SourcesOutcome {
  const listed = readReleases({ repository, readers, windowStart, clone });
  if (listed === null) return { refusal: "its releases could not be read" };
  const releases = ordered(listed);
  if (releases === null) return { refusal: "a release has no publish time that can be read" };
  const merged = attempt(() => readers.mergedPrs(repository, { since: releases.length === 0 ? null : new Date(windowStart).toISOString() }));
  if (merged === null && releases.length === 0) return { refusal: "it has no release and its merged pull requests could not be read" };
  return { releases, merged };
}

/**
 * Releases ordered by publish time, or `null` when any release has no readable time (an order cannot be trusted).
 * @param releases the releases as the reader returns them
 */
function ordered(releases: Release[]): StampedRelease[] | null {
  const stamped = releases.map((release) => ({ ...release, at: Date.parse(release.publishedAt) }));
  return stamped.some((release) => Number.isNaN(release.at)) ? null : stamped.toSorted((a, b) => a.at - b.at);
}

/**
 * The releases, `[]` when the declared npm package was never published (the registry's 404), or `null` when the read was refused. A 404 is told from a
 * network error by the reader's `NEVER_PUBLISHED` code, and only an npm repository can have one: a tag repository's 404 is a refusal like any other.
 * @param options the repository, its readers, the window's start and its clone reader
 * @param options.repository the repository
 * @param options.readers the readers that fetch each source
 * @param options.windowStart the start of the window, in ms
 * @param options.clone the clone reader of the repository
 */
function readReleases({ repository, readers, windowStart, clone }: ReadReleasesInput): Release[] | null {
  try {
    return readers.releases(repository, { since: new Date(windowStart).toISOString(), tagCommit: clone.tagCommit });
  } catch (error) {
    const isNeverPublished = isShaped<Thrown>(error) && error.code === NEVER_PUBLISHED;
    return isNeverPublished && repository.release.kind === "npm" ? [] : null;
  }
}
