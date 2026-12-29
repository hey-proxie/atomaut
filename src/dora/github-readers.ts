/**
 * The readers that fetch a repository's releases, merged pull requests, regression rows and promotion records from GitHub and the npm registry.
 */
import { presentFields } from "../lib/received.ts";
import { rows } from "../plugins/rows.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { readMergedPullRequests, sincePageSize } from "../ticket-port/rows-since.ts";
import { everyItemShaped, isShaped, onlyShapedItems } from "../trace/shaped.ts";
import type { Attestation, Attestations, ClosingReference, CommitRead, ComparedPage, FixByReferenceOptions, FixedBy, FixOutcome, MergedListing, MergeReader, NpmDocument, NpmReleasesFromOptions, NpmRepository, PromotionRecordsOptions, ProvenanceStatement, RegressionListing, RegressionRow, ReleaseListing, ResolveCommitOptions, ResolvedDependency, TaggedRelease, TagReleasesFromOptions } from "./github-readers.types.ts";
import type { PromotionRecords, Readers, Regression, Release, ReleaseWindow, Repository } from "./index.types.ts";
import { attempt, ghText, READ_TIMEOUT_SECONDS, run } from "./read-budget.ts";
import { NEVER_PUBLISHED } from "./reading-rules.ts";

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
 * @param repository the `owner/name` of the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names; `null` when GitHub does not know it
 */
const commitOf = (repository: string, ref: string): string | null => readCommit(repository, ref)?.sha ?? null;

/**
 * @param repository the `owner/name` of the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names with its parent; `null` when GitHub does not know it
 */
function readCommit(repository: string, ref: string): CommitRead | null {
  const answer = attempt(() => rows().commitAndParentsTextOf({ repo: repository, ref, run: ghText }).trim());
  const [sha, parents = ""] = answer === null ? [] : answer.split(" ");
  if (sha === undefined || sha.length !== SHA_LENGTH) return null;
  const parent = parents.length === SHA_LENGTH ? parents : null;
  onlyParents.set(`${repository}@${sha}`, parent);
  return { sha, parent };
}

/**
 * @param repository the `owner/name` of the repository
 * @param commit the commit whose parent is wanted
 * @returns its only parent, `null` when it has none or two, or it could not be read
 */
function parentOf(repository: string, commit: string): string | null {
  const key = `${repository}@${commit}`;
  return onlyParents.has(key) ? onlyParents.get(key) ?? null : readCommit(repository, commit)?.parent ?? null;
}

/**
 * A version that held a package NAME (`0.0.0-reserved.0`, `0.0.0-stage`): published to reserve it, never a deployment of anything.
 * @param version the version to judge
 */
export const isNameReservation = (version: string) => version.startsWith("0.0.0-");

/**
 * curl runs without `-f`, because `-f` would make a 404 (never published) and a failed read the same exit status.
 * @param repository the npm repository whose releases are read
 * @param window the read's window
 * @param window.since the start of the window, as an ISO time
 * @param window.tagCommit the commit a tag names, read from the clone; `null` when the clone does not hold the tag
 * @returns the releases in the window
 */
function npmReleases(repository: NpmRepository, { since, tagCommit }: ReleaseWindow): Release[] {
  const url = `https://registry.npmjs.org/${repository.release.package.replace("/", "%2f")}`;
  const answer = run("curl", ["-sS", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", "-w", "\n%{http_code}", url]);
  const split = answer.lastIndexOf("\n");
  const status = answer.slice(split + 1);
  if (status === HTTP_NOT_FOUND) throw neverPublished(repository.release.package);
  if (status !== HTTP_OK) throw new Error(`the registry answered HTTP ${status} for ${repository.release.package}`);
  return npmReleasesFrom({ document: registryDocument(answer.slice(0, split), repository.release.package), repository, since, commits: { commitOf: (repositoryName, ref) => tagCommit?.(ref) ?? commitOf(repositoryName, ref), attestedCommit } });
}

function registryDocument(text: string, npmPackage: string): NpmDocument {
  const document: unknown = JSON.parse(text);
  if (!isShaped<NpmDocument>(document)) throw new Error(`the registry's document for ${npmPackage} is not an object`);
  return document;
}

/**
 * @param npmPackage the package name
 * @param version the version whose attestation is read
 * @returns `null` when the attestation cannot be read or names no commit
 */
function attestedCommit(npmPackage: string, version: string): string | null {
  const url = `https://registry.npmjs.org/-/npm/v1/attestations/${npmPackage.replace("/", "%2f")}@${version}`;
  return attempt(() => commitFromAttestations(attestationDocument(url)));
}

/** @param url the registry's attestations address @returns the document it answers with */
const attestationDocument = (url: string): unknown => JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]));

/**
 * The commit a version's provenance attestation says it was built from. Reads only the `slsa.dev/provenance/v1` statement and only a 40-character
 * `gitCommit`, so a malformed or absent one is `null` (unplaced, i.e. `unknown`), never a guess.
 * @param document the registry's `attestations` document for one version @returns {string | null}
 */
export function commitFromAttestations(document: unknown): string | null {
  const payload = provenancePayload(document);
  if (typeof payload !== "string") return null;
  const statement: unknown = attempt(() => JSON.parse(Buffer.from(payload, "base64").toString("utf8")));
  const commit = dependenciesOf(statement).find((dependency) => dependency.digest?.gitCommit)?.digest?.gitCommit;
  return isGitCommitSha(commit) ? commit : null;
}

function provenancePayload(document: unknown): unknown {
  const attestations = isShaped<Attestations>(document) ? document.attestations : undefined;
  const provenance = Array.isArray(attestations) ? onlyShapedItems<Attestation>(attestations).find((a) => a.predicateType === PROVENANCE_PREDICATE) : undefined;
  return provenance?.bundle?.dsseEnvelope?.payload;
}

function dependenciesOf(statement: unknown): ResolvedDependency[] {
  const resolved = isShaped<ProvenanceStatement>(statement) ? statement.predicate?.buildDefinition?.resolvedDependencies : undefined;
  return Array.isArray(resolved) ? onlyShapedItems<ResolvedDependency>(resolved) : [];
}

/**
 * Whether a string is a full lowercase git commit SHA, the shape a provenance `gitCommit` must have to be trusted as a placement.
 * @param commit the candidate string read from the statement
 */
function isGitCommitSha(commit: unknown): commit is string {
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
export function npmReleasesFrom({ document, repository, since, commits }: NpmReleasesFromOptions): Release[] {
  const npmPackage = repository.release.package;
  return Object.entries(document.versions ?? {}).filter(([version]) => !isNameReservation(version)).map(([version, meta]) => ({
    id: version, publishedAt: document.time?.[version] ?? "", deprecated: Boolean(meta.deprecated),
    commit: resolveCommit({ publishedAt: document.time?.[version], since, known: meta.gitHead,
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
function resolveCommit({ publishedAt, since, known, lookups }: ResolveCommitOptions): string | null {
  if (known) return known;
  if (publishedAt === undefined || Date.parse(publishedAt) < Date.parse(since)) return null;
  for (const lookup of lookups) {
    const commit = lookup();
    if (commit !== null) return commit;
  }
  return null;
}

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
function tagReleases(repository: Repository, { since, tagCommit }: ReleaseWindow): Release[] {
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
function promotionRecords(repository: NpmRepository): PromotionRecords {
  const npmPackage = repository.release.package;
  const releases = releaseListingsOf(repository.repo);
  return promotionRecordsFrom({ releases, latest: latestTag(npmPackage), npmPackage });
}

/** @param npmPackage @returns {string | null} the version the `latest` dist-tag names; throws when the registry cannot say */
function latestTag(npmPackage: string): string | null {
  const { latest } = distributionTagsOf(npmPackage);
  return typeof latest === "string" ? latest : null;
}

/** @param npmPackage @returns {Record<string, string>} the package's dist-tags; throws when the registry cannot say */
function distributionTagsOf(npmPackage: string): Record<string, string> {
  const url = `https://registry.npmjs.org/-/package/${npmPackage.replace("/", "%2f")}/dist-tags`;
  const tags: unknown = JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]));
  if (!isShaped<Record<string, string>>(tags)) throw new Error(`the registry's dist-tags for ${npmPackage} are not a map`);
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
export function promotionRecordsFrom({ releases, latest, npmPackage }: PromotionRecordsOptions): PromotionRecords {
  const prefix = `${npmPackage}@`;
  const named = publishedUnder(releases, prefix);
  return { latest, notes: Object.fromEntries(named.map((release) => [release.tag_name.slice(prefix.length), release.body ?? ""])) };
}

/** The most `regression` rows one read returns, as `gh issue list --state all --limit` was. */
const REGRESSION_ROWS_LIMIT = 200;

/**
 * The `regression` rows of a repository, `[]` for one whose issues are DISABLED (it has no rows and can have none: `gh issue list` refuses it, which would
 * read as `unknown` for every metric of a repository that only exists to hold code, #3171). A failed read of the setting itself throws, and is refused.
 * @param repository the repository whose rows are read
 * @param since the start of the window, as an ISO time
 * @returns the regression rows of the repository
 */
function regressionRows(repository: string, since: string): Regression[] {
  if (!rows().hasIssuesEnabled({ repo: repository, run: ghText })) return [];
  return regressionRowsOf(repository).map((row) => ({
    number: row.number, openedAt: row.createdAt, closedAt: row.closedAt ?? null,
    ...(row.closedAt && row.closedAt >= since ? fixOf(repository, row.closedByPullRequestsReferences ?? []) : { fixCommit: null, fixMergedAt: null }),
  }));
}

/**
 * The newest {@link REGRESSION_ROWS_LIMIT} rows labelled `regression`, open and closed, in `gh issue list --json` shape. #5076: `--label` was sent as a GitHub SEARCH;
 * the open and the closed rows are two `repository.issues(labels:)` connection reads, merged and cut at the same newest-created window `--state all --limit` gave.
 * A read that fails THROWS, which `regressions` already turns into `unknown`.
 * @param repository @returns {any[]}
 */
function regressionRowsOf(repository: string): RegressionRow[] {
  const select = "number createdAt closedAt closedByPullRequestsReferences(first:10){nodes{number repository{name owner{login}}}}";
  const asked = { label: "regression", select, run: ghText, repo: repository };
  const listed = [...readRowsByLabel({ ...asked, state: "OPEN" }), ...readRowsByLabel({ ...asked, state: "CLOSED", newest: REGRESSION_ROWS_LIMIT })];
  const rows = everyItemShaped<RegressionListing>(listed, `the regression rows of ${repository}`).map((row) => presentFields<RegressionListing>(row));
  return rows.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, REGRESSION_ROWS_LIMIT)
    .map((row) => ({ ...row, closedByPullRequestsReferences: row.closedByPullRequestsReferences?.nodes ?? [] }));
}

/** The most merged pull requests one read returns, as `gh pr list --limit` was (a window with more is refused; `since: null` is the newest of them). */
const MERGED_PRS_LIMIT = 1000;

/**
 * The repository's merged pull requests since `since` (all of them, newest first, when `null`), in `gh pr list --json` shape. #5076: a connection read, not `--search merged:>=`,
 * which GitHub sends as a SEARCH. A window of more than {@link MERGED_PRS_LIMIT} merges THROWS, so a count is never a quiet undercount.
 * @param repository @param {string | null} since @returns {any[]}
 */
function mergedPullRequestsOf(repository: string, since: string | null): MergedListing[] {
  const select = "number mergeCommit{oid} files(first:100){nodes{path}} body";
  const asked = { repo: repository, select, run: ghText };
  const window = since === null ? { newest: MERGED_PRS_LIMIT } : { since, maxPages: MERGED_PRS_LIMIT / sincePageSize() };
  return everyItemShaped<MergedListing>(readMergedPullRequests({ ...asked, window }), `the merged pull requests of ${repository}`).map((pr) => presentFields<MergedListing>(pr));
}

const isNpm = (repository: Repository): repository is NpmRepository => repository.release.kind === "npm";

export const githubReaders: Readers = {
  releases: (repository, window) => (isNpm(repository) ? npmReleases(repository, window) : tagReleases(repository, window)),
  mergedPrs: (repository, { since }) => mergedPullRequestsOf(repository.repo, since).map((pr) => ({
    number: pr.number, mergedAt: pr.mergedAt, mergeCommit: pr.mergeCommit?.oid ?? null, paths: Array.isArray(pr.files) ? pr.files.map((f) => f.path) : null, body: pr.body ?? null,
  })),
  regressions: (repository, { since }) => regressionRows(repository.repo, since),
  promotions: (repository) => (isNpm(repository) ? promotionRecords(repository) : null),
  distTags: (repository) => (repository.release.kind === "npm" ? distributionTagsOf(repository.release.package) : null),
  parentOf: (repository, commit) => parentOf(repository.repo, commit),
  range: (repository, { base, head }) => {
    const pages = everyItemShaped<ComparedPage>(rows().compareRangeOf({ repo: repository.repo, base, head, run: ghText }), `the comparison ${base}...${head} of ${repository.repo}`);
    return { status: pages[0].status, commits: pages.flatMap((page) => page.commits.map((commit) => commit.sha))};
  },
};

const mergeFromGithub: MergeReader = (repository, number) => rows().pullMergeOf({ repo: repository, number, run: ghText });

/**
 * The pull request IN THIS REPOSITORY that closed a regression row: its merge commit and when it merged. The row's own `closedAt` is NOT the merge time, and
 * the window test and the base of every range are measured from the commit, so it is read from the pull request. A row can be closed by a pull request in
 * ANOTHER repository (measured: a row here closed by one in `agent-org`), whose commit is in no history of this one; it is skipped, and the row is named as
 * closed with no release to measure to (`unattributed`). A row closed with no merged pull request behind it has none either.
 * @param repository the repository the row is in
 * @param references the pull requests that closed the row, as GitHub names them
 * @param mergeOf reads the merge of a pull request of `repository`, from GitHub by default
 */
export function fixOf(repository: string, references: ClosingReference[], mergeOf: MergeReader = mergeFromGithub): FixOutcome {
  for (const reference of references) {
    const fix = fixByReference({ repo: repository, reference, mergeOf });
    if (fix !== null) return fix;
  }
  return { fixCommit: null, fixMergedAt: null };
}

/**
 * The merge of one pull request that closed a row, when it is in this repository and merged.
 * @param options the repository and the pull request GitHub names as closing the row
 * @param options.repo the repository the row is in
 * @param options.reference the pull request that closed the row
 * @param options.mergeOf reads the merge of a pull request of `repository`
 */
function fixByReference({ repo: repository, reference, mergeOf }: FixByReferenceOptions): FixedBy | null {
  if (reference.repository === undefined || `${reference.repository.owner.login}/${reference.repository.name}` !== repository) return null;
  const merged = attempt(() => mergeOf(repository, reference.number));
  return merged?.mergeCommit?.oid ? { fixCommit: merged.mergeCommit.oid, fixMergedAt: merged.mergedAt ?? null } : null;
}
