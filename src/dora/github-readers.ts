/**
 * The readers that fetch a repository's releases, merged pull requests, regression rows and promotion records from GitHub and the npm registry.
 */
import { NEVER_PUBLISHED } from "./reading-rules.ts";
import type { Repository, Release, Regression, Readers, ReleaseWindow, PromotionRecords } from "./reading-shapes.ts";
import { READ_TIMEOUT_SECONDS, run, ghText, attempt } from "./read-budget.ts";
import { rows } from "../plugins/rows.ts";
import { readMergedPullRequests, sincePageSize } from "../ticket-port/rows-since.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";

const SHA_LENGTH = 40;

const HTTP_OK = "200";
const HTTP_NOT_FOUND = "404";
/** The attestation predicate that names the build's source; the registry also serves a `publish` attestation beside it, which names no commit. */
const PROVENANCE_PREDICATE = "https://slsa.dev/provenance/v1";

/** @param name @returns {Error} */
const neverPublished = (name: string): Error => Object.assign(new Error(`the registry has no package ${name}`), { code: NEVER_PUBLISHED });

/**
 * The ONE parent of every commit this process has read, keyed `repo@sha` (a commit's parents never change, so it is never stale): `null` for a commit with none or with two.
 * Filled by the call that resolves a release's commit, which already carries the parents, so knowing them costs no read of its own (a11ign/a11ign#3910).
 * @type {Map<string, string | null>}
 */
const onlyParents: Map<string, string | null> = new Map();

/**
 * @param repo the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names; `null` when GitHub does not know it
 */
const commitOf = (repo: string, ref: string): string | null => readCommit(repo, ref)?.sha ?? null;

/**
 * @param repo the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names with its parent; `null` when GitHub does not know it
 */
function readCommit(repo: string, ref: string): { sha: string; parent: string | null; } | null {
  const answer = attempt(() => rows().commitAndParentsTextOf({ repo, ref, run: ghText }).trim());
  const [sha, parents = ""] = answer === null ? [] : answer.split(" ");
  if (sha === undefined || sha.length !== SHA_LENGTH) return null;
  const parent = parents.length === SHA_LENGTH ? parents : null;
  onlyParents.set(`${repo}@${sha}`, parent);
  return { sha, parent };
}

/**
 * @param repo the repository
 * @param commit the commit whose parent is wanted
 * @returns its only parent, `null` when it has none or two, or it could not be read
 */
function parentOf(repo: string, commit: string): string | null {
  const key = `${repo}@${commit}`;
  return onlyParents.has(key) ? onlyParents.get(key) ?? null : readCommit(repo, commit)?.parent ?? null;
}

/**
 * A version that held a package NAME (`0.0.0-reserved.0`, `0.0.0-stage`): published to reserve it, never a deployment of anything.
 * @param version the version to judge
 */
export const isNameReservation = (version: string) => version.startsWith("0.0.0-");

export type CommitReaders = { commitOf: (repo: string, ref: string) => string | null, attestedCommit: (npmPackage: string, version: string) => string | null };

/**
 * curl runs without `-f`, because `-f` would make a 404 (never published) and a failed read the same exit status.
 * @param repository the npm repository whose releases are read
 * @param window the read's window
 * @param window.since the start of the window, as an ISO time
 * @param window.tagCommit the commit a tag names, read from the clone; `null` when the clone does not hold the tag
 * @returns the releases in the window
 */
function npmReleases(repository: Repository & { release: { kind: "npm"; package: string; }; }, { since, tagCommit }: ReleaseWindow): Release[] {
  const url = `https://registry.npmjs.org/${repository.release.package.replace("/", "%2f")}`;
  const answer = run("curl", ["-sS", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", "-w", "\n%{http_code}", url]);
  const split = answer.lastIndexOf("\n");
  const status = answer.slice(split + 1);
  if (status === HTTP_NOT_FOUND) throw neverPublished(repository.release.package);
  if (status !== HTTP_OK) throw new Error(`the registry answered HTTP ${status} for ${repository.release.package}`);
  return npmReleasesFrom({ document: JSON.parse(answer.slice(0, split)), repository, since, commits: { commitOf: (repo, ref) => tagCommit?.(ref) ?? commitOf(repo, ref), attestedCommit } });
}

/**
 * @param npmPackage the package name
 * @param version the version whose attestation is read
 * @returns `null` when the attestation cannot be read or names no commit
 */
function attestedCommit(npmPackage: string, version: string): string | null {
  const url = `https://registry.npmjs.org/-/npm/v1/attestations/${npmPackage.replace("/", "%2f")}@${version}`;
  return attempt(() => commitFromAttestations(JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]))));
}

/**
 * The commit a version's provenance attestation says it was built from. Reads only the `slsa.dev/provenance/v1` statement and only a 40-character
 * `gitCommit`, so a malformed or absent one is `null` (unplaced, i.e. `unknown`), never a guess.
 * @param document the registry's `attestations` document for one version @returns {string | null}
 */
export function commitFromAttestations(document: any): string | null {
  const payload = document?.attestations?.find((a: any) => a?.predicateType === PROVENANCE_PREDICATE)?.bundle?.dsseEnvelope?.payload;
  if (typeof payload !== "string") return null;
  const statement = attempt(() => JSON.parse(Buffer.from(payload, "base64").toString("utf8")));
  const source = statement?.predicate?.buildDefinition?.resolvedDependencies?.find((dependency: any) => dependency?.digest?.gitCommit);
  const commit = source?.digest?.gitCommit;
  return isGitCommitSha(commit) ? commit : null;
}

/**
 * Whether a string is a full lowercase git commit SHA, the shape a provenance `gitCommit` must have to be trusted as a placement.
 * @param commit the candidate string read from the statement
 */
function isGitCommitSha(commit: unknown): boolean {
  return typeof commit === "string" && commit.length === SHA_LENGTH && /^[0-9a-f]+$/.test(commit);
}

/**
 * The releases of an npm package from its registry document: name reservations dropped, and each version in the window placed by its `gitHead`, then its
 * tag, then its attestation. The attestation read costs ONE request per release in the window that has neither of the first two. A package published through CI provenance has no `gitHead` and no tag, so its attestation is the one place its commit is named.
 * @param input @returns {Release[]}
 * @param input.document the document
 * @param input.repository the repository
 * @param input.since the string
 * @param input.commits the CommitReaders
 */
export function npmReleasesFrom({ document, repository, since, commits }: { document: any; repository: Repository & { release: { kind: "npm"; package: string; }; }; since: string; commits: CommitReaders; }): Release[] {
  const npmPackage = repository.release.package;
  return Object.entries(document.versions ?? {}).filter(([version]) => !isNameReservation(version)).map(([version, meta]) => ({
    id: version, publishedAt: document.time?.[version], deprecated: Boolean((meta as any).deprecated),
    commit: resolveCommit({ publishedAt: document.time?.[version], since, known: (meta as any).gitHead,
      lookups: [() => commits.commitOf(repository.repo, `v${version}`), () => commits.attestedCommit(npmPackage, version)] }),
  }));
}

/**
 * A release's commit, resolved only for a release inside the window: one older cannot contain a change merged in it, and asking for every tag of a
 * long-lived package is hundreds of calls for nothing. `null` for an older one, and for one no lookup can place. `lookups` run in order and stop at the
 * first answer, so a costlier read is only made for a release the cheaper ones could not place.
 * @param release @returns {string | null}
 * @param release.publishedAt the string
 * @param release.since the string
 * @param release.known the string
 * @param release.lookups `lookups` run in order and stop at the first answer, so a costlier read is only made for a release the cheaper ones could not place.
 */
function resolveCommit({ publishedAt, since, known, lookups }: { publishedAt: string | undefined; since: string; known: string | undefined; lookups: (() => string | null)[]; }): string | null {
  if (known) return known;
  if (publishedAt === undefined || Date.parse(publishedAt) < Date.parse(since)) return null;
  for (const lookup of lookups) {
    const commit = lookup();
    if (commit !== null) return commit;
  }
  return null;
}

/**
 * The `v*` tags that have a published GitHub Release.
 * @param repository the repository whose tags are read
 * @param window the read's window
 * @param window.since the start of the window, as an ISO time
 * @param window.tagCommit the commit a tag names, read from the clone; `null` when the clone does not hold the tag
 * @returns the releases in the window
 */
function tagReleases(repository: Repository, { since, tagCommit }: ReleaseWindow): Release[] {
  const releases = rows().releasesOf({ repo: repository.repo, run: ghText });
  return tagReleasesFrom({ rows: releases, repository, since, commits: { commitOf, ...(tagCommit === undefined ? {} : { tagCommit }) } });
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
 * @param input.commits the object with `commitOf`, `tagCommit`
 * @param input.commits.commitOf the function
 * @param input.commits.tagCommit THAT COMMIT IS READ FROM THE CLONE (`tagCommit`, one `for-each-ref` for every tag) and only a tag the clone does not hold is asked of GitHub, its own `commits/<tag>` call.
 */
export function tagReleasesFrom({ rows, repository, since, commits }: { rows: any[]; repository: Repository; since: string; commits: { commitOf: (repo: string, ref: string) => string | null; tagCommit?: (tag: string) => string | null; }; }): Release[] {
  return rows.filter((r: any) => !r.draft && typeof r.tag_name === "string" && r.tag_name.startsWith("v")).map((release: any) => ({
    id: release.tag_name, publishedAt: release.published_at, deprecated: false,
    commit: resolveCommit({ publishedAt: release.published_at, since, known: undefined, lookups: [() => commits.tagCommit?.(release.tag_name) ?? null, () => commits.commitOf(repository.repo, release.tag_name)] }),
  }));
}

/** @param repository @returns {PromotionRecords} */
function promotionRecords(repository: Repository & { release: { kind: "npm"; package: string; }; }): PromotionRecords {
  const npmPackage = repository.release.package;
  const releases = rows().releasesOf({ repo: repository.repo, run: ghText });
  return promotionRecordsFrom({ releases, latest: latestTag(npmPackage), npmPackage });
}

/** @param npmPackage @returns {string | null} the version the `latest` dist-tag names; throws when the registry cannot say */
function latestTag(npmPackage: string): string | null {
  const { latest } = distTagsOf(npmPackage);
  return typeof latest === "string" ? latest : null;
}

/** @param npmPackage @returns {Record<string, string>} the package's dist-tags; throws when the registry cannot say */
function distTagsOf(npmPackage: string): Record<string, string> {
  const url = `https://registry.npmjs.org/-/package/${npmPackage.replace("/", "%2f")}/dist-tags`;
  const tags = JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]));
  if (tags === null || typeof tags !== "object" || Array.isArray(tags)) throw new Error(`the registry's dist-tags for ${npmPackage} are not a map`);
  return tags;
}

/**
 * The records of a package's promotions: the notes of each GitHub Release named `<package>@<version>`, keyed by version (drafts are not Releases yet), beside the version
 * `latest` names now. A Release of another package of the repository is not this package's version.
 * @param input @returns {PromotionRecords}
 * @param input.releases the list
 * @param input.latest The records of a package's promotions: the notes of each GitHub Release named `<package>@<version>`, keyed by version (drafts are not Releases yet), beside the version `latest` names now.
 * @param input.npmPackage the string
 */
export function promotionRecordsFrom({ releases, latest, npmPackage }: { releases: any[]; latest: string | null; npmPackage: string; }): PromotionRecords {
  const prefix = `${npmPackage}@`;
  const named = releases.filter((release) => !release.draft && typeof release.tag_name === "string" && release.tag_name.startsWith(prefix));
  return { latest, notes: Object.fromEntries(named.map((release) => [release.tag_name.slice(prefix.length), release.body ?? ""])) };
}

/** The most `regression` rows one read returns, as `gh issue list --state all --limit` was. */
const REGRESSION_ROWS_LIMIT = 200;

/**
 * The `regression` rows of a repository, `[]` for one whose issues are DISABLED (it has no rows and can have none: `gh issue list` refuses it, which would
 * read as `unknown` for every metric of a repository that only exists to hold code, #3171). A failed read of the setting itself throws, and is refused.
 * @param repo the repository whose rows are read
 * @param since the start of the window, as an ISO time
 * @returns the regression rows of the repository
 */
function regressionRows(repo: string, since: string): Regression[] {
  if (!rows().hasIssuesEnabled({ repo, run: ghText })) return [];
  return regressionRowsOf(repo).map((row: any) => ({
    number: row.number, openedAt: row.createdAt, closedAt: row.closedAt ?? null,
    ...(row.closedAt && row.closedAt >= since ? fixOf(repo, row.closedByPullRequestsReferences ?? []) : { fixCommit: null, fixMergedAt: null }),
  }));
}

/**
 * The newest {@link REGRESSION_ROWS_LIMIT} rows labelled `regression`, open and closed, in `gh issue list --json` shape. #5076: `--label` was sent as a GitHub SEARCH;
 * the open and the closed rows are two `repository.issues(labels:)` connection reads, merged and cut at the same newest-created window `--state all --limit` gave.
 * A read that fails THROWS, which `regressions` already turns into `unknown`.
 * @param repo @returns {any[]}
 */
function regressionRowsOf(repo: string): any[] {
  const select = "number createdAt closedAt closedByPullRequestsReferences(first:10){nodes{number repository{name owner{login}}}}";
  const asked = { label: "regression", select, run: ghText, repo };
  const rows = [...readRowsByLabel({ ...asked, state: "OPEN" }), ...readRowsByLabel({ ...asked, state: "CLOSED", newest: REGRESSION_ROWS_LIMIT })];
  return rows.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, REGRESSION_ROWS_LIMIT)
    .map((row) => ({ ...row, closedByPullRequestsReferences: row.closedByPullRequestsReferences?.nodes ?? [] }));
}

/** The most merged pull requests one read returns, as `gh pr list --limit` was (a window with more is refused; `since: null` is the newest of them). */
const MERGED_PRS_LIMIT = 1000;

/**
 * The repository's merged pull requests since `since` (all of them, newest first, when `null`), in `gh pr list --json` shape. #5076: a connection read, not `--search merged:>=`,
 * which GitHub sends as a SEARCH. A window of more than {@link MERGED_PRS_LIMIT} merges THROWS, so a count is never a quiet undercount.
 * @param repo @param {string | null} since @returns {any[]}
 */
function mergedPullRequestsOf(repo: string, since: string | null): any[] {
  const select = "number mergeCommit{oid} files(first:100){nodes{path}} body";
  const asked = { repo, select, run: ghText };
  return readMergedPullRequests({ ...asked, window: since === null ? { newest: MERGED_PRS_LIMIT } : { since, maxPages: MERGED_PRS_LIMIT / sincePageSize() } });
}

export const githubReaders: Readers = {
  releases: (repository, window) => (repository.release.kind === "npm" ? npmReleases((repository as any), window) : tagReleases(repository, window)),
  mergedPrs: (repository, { since }) => mergedPullRequestsOf(repository.repo, since).map((pr: any) => ({
    number: pr.number, mergedAt: pr.mergedAt, mergeCommit: pr.mergeCommit?.oid ?? null, paths: Array.isArray(pr.files) ? pr.files.map((f: any) => f.path) : null, body: pr.body ?? null,
  })),
  regressions: (repository, { since }) => regressionRows(repository.repo, since),
  promotions: (repository) => (repository.release.kind === "npm" ? promotionRecords((repository as any)) : null),
  distTags: (repository) => (repository.release.kind === "npm" ? distTagsOf(repository.release.package) : null),
  parentOf: (repository, commit) => parentOf(repository.repo, commit),
  range: (repository, { base, head }) => {
    const pages = rows().compareRangeOf({ repo: repository.repo, base, head, run: ghText });
    return { status: pages[0].status, commits: pages.flatMap((page: any) => page.commits.map((commit: any) => commit.sha))};
  },
};

/** A pull request GitHub names as closing a regression row, with the repository it is in when GitHub names one. */
type ClosingReference = { number: number; repository?: { name: string; owner: { login: string; }; }; };

/** The merge of the pull request `number` of `repo`, as GitHub gives it. */
type MergeReader = (repo: string, number: number) => { mergeCommit?: { oid?: string } | null; mergedAt?: string | null } | null;

const mergeFromGithub: MergeReader = (repo, number) => rows().pullMergeOf({ repo, number, run: ghText });

/**
 * The pull request IN THIS REPOSITORY that closed a regression row: its merge commit and when it merged. The row's own `closedAt` is NOT the merge time, and
 * the window test and the base of every range are measured from the commit, so it is read from the pull request. A row can be closed by a pull request in
 * ANOTHER repository (measured: a row here closed by one in `agent-org`), whose commit is in no history of this one; it is skipped, and the row is named as
 * closed with no release to measure to (`unattributed`). A row closed with no merged pull request behind it has none either.
 * @param repo the repository the row is in
 * @param references the pull requests that closed the row, as GitHub names them
 * @param mergeOf reads the merge of a pull request of `repo`, from GitHub by default
 */
export function fixOf(repo: string, references: ClosingReference[], mergeOf: MergeReader = mergeFromGithub): { fixCommit: string | null; fixMergedAt: string | null; } {
  for (const reference of references) {
    const fix = fixByReference({ repo, reference, mergeOf });
    if (fix !== null) return fix;
  }
  return { fixCommit: null, fixMergedAt: null };
}

/**
 * The merge of one pull request that closed a row, when it is in this repository and merged.
 * @param options the repository and the pull request GitHub names as closing the row
 * @param options.repo the repository the row is in
 * @param options.reference the pull request that closed the row
 * @param options.mergeOf reads the merge of a pull request of `repo`
 */
function fixByReference({ repo, reference, mergeOf }: { repo: string; reference: ClosingReference; mergeOf: MergeReader; }): { fixCommit: string; fixMergedAt: string | null; } | null {
  if (reference.repository === undefined || `${reference.repository.owner.login}/${reference.repository.name}` !== repo) return null;
  const merged = attempt(() => mergeOf(repo, reference.number));
  return merged?.mergeCommit?.oid ? { fixCommit: merged.mergeCommit.oid, fixMergedAt: merged.mergedAt ?? null } : null;
}
