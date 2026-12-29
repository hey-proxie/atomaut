/** A repository's GitHub Releases, read for a tag repository's releases and for where an npm package's `latest` moved. */
import { presentFields } from "../../lib/received.ts";
import { rows } from "../../plugins/rows.ts";
import type { NpmRepository, PromotionRecordsOptions, ReleaseListing, TaggedRelease,TagReleasesFromOptions } from "../github-readers.types.ts";
import type { PromotionRecords, Release, ReleaseWindow, Repository } from "../index.types.ts";
import { ghText } from "../read-budget.ts";
import { commitOf, resolveCommit } from "./commit-lookups.ts";
import { latestTag } from "./npm-registry.ts";

/**
 * The GitHub Releases of a repository, a `null` of the answer left out.
 * @param repository the repository whose Releases are read
 */
const releaseListingsOf = (repository: string) => rows().releasesOf({ repo: repository, run: ghText }).map((release: unknown) => presentFields<ReleaseListing>(release));

/**
 * The `v*` tags that have a published GitHub Release.
 * @param repository the repository whose tags are read
 * @param window the read's window
 * @param window.since the start of the window, as an ISO time
 * @param window.tagCommit the commit a tag names, read from the clone; `null` when the clone does not hold the tag
 * @returns the releases in the window
 */
export function tagReleases(repository: Repository, { since, tagCommit }: ReleaseWindow): Release[] {
  const releases = releaseListingsOf(repository.repo);
  return tagReleasesFrom({ rows: releases, repository, since, commits: { commitOf, ...(tagCommit !== undefined && { tagCommit }) } });
}

/**
 * The releases of a tag repository from its GitHub Releases: the `v*` tags that have one published, each placed by the commit its tag names. THAT COMMIT IS READ FROM THE CLONE
 * (`tagCommit`, one `for-each-ref` for every tag) and only a tag the clone does not hold is asked of GitHub, its own `commits/<tag>` call. Measured 2026-10-10 for `a11ign/agent-org`:
 * the release list, then 409 `commits/<tag>` calls of 0.4 to 2.7 s (218 s together), then `gh pr list` with the 17 s of the 240 s budget that were left, which is less than the 24 s it takes:
 * it was ended by the budget and not by its own 90 s, and the lead time, the failure rate and the restore time went `unknown` with it.
 * @param input @returns {Release[]}
 * @param input.rows the list
 * @param input.repository the Repository
 * @param input.since the string
 * @param input.commits the commit readers: THAT COMMIT IS READ FROM THE CLONE (`tagCommit`, one `for-each-ref` for every tag) and only a tag the clone does not hold is asked of GitHub, its own `commits/<tag>` call.
 */
export function tagReleasesFrom({ rows, repository, since, commits }: TagReleasesFromOptions): Release[] {
  return publishedUnder(rows, "v").map((release) => ({
    id: release.tag_name, publishedAt: release.published_at ?? "", deprecated: false,
    commit: resolveCommit({ publishedAt: release.published_at, since, known: undefined, lookups: [() => commits.tagCommit?.(release.tag_name) ?? null, () => commits.commitOf(repository.repo, release.tag_name)] }),
  }));
}

/**
 * The Releases that are not drafts and whose tag starts with `prefix`.
 * @param releases the Releases of a repository
 * @param prefix what the tag begins with
 */
function publishedUnder(releases: ReleaseListing[], prefix: string): TaggedRelease[] {
  return releases.filter(isTagged).filter((release) => !release.draft && release.tag_name.startsWith(prefix));
}

const isTagged = (release: ReleaseListing): release is TaggedRelease => typeof release.tag_name === "string";

/** @param repository @returns {PromotionRecords} */
export function promotionRecords(repository: NpmRepository): PromotionRecords {
  const npmPackage = repository.release.package;
  const releases = releaseListingsOf(repository.repo);
  return promotionRecordsFrom({ releases, latest: latestTag(npmPackage), npmPackage });
}

/**
 * The records of a package's promotions: the notes of each GitHub Release named `<package>@<version>`, keyed by version (drafts are not Releases yet), beside the version
 * `latest` names now. A Release of another package of the repository is not this package's version.
 * @param input @returns {PromotionRecords}
 * @param input.releases the list
 * @param input.latest The records of a package's promotions: the notes of each GitHub Release named `<package>@<version>`, keyed by version (drafts are not Releases yet), beside the version `latest` names now.
 * @param input.npmPackage the string
 */
export function promotionRecordsFrom({ releases, latest, npmPackage }: PromotionRecordsOptions): PromotionRecords {
  const prefix = `${npmPackage}@`;
  const named = publishedUnder(releases, prefix);
  return { latest, notes: Object.fromEntries(named.map((release) => [release.tag_name.slice(prefix.length), release.body ?? ""])) };
}
