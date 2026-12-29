import type { Repository } from "./index.types.ts";

/** A repository whose releases are npm versions, with its package name. */
export type NpmRepository = Repository & { release: { kind: "npm"; package: string; }; };

/** The commit readers a release is placed with: a tag's commit by name, and a version's attested commit. */
export type CommitReaders = { commitOf: (repository: string, ref: string) => string | null, attestedCommit: (npmPackage: string, version: string) => string | null };

/** The commit a tag or sha names, with its only parent (`null` for none or two). */
export type CommitRead = { sha: string; parent: string | null; };

/** An npm registry document, the repository it is read for, the window's start, and the commit readers. */
export type NpmReleasesFromOptions = { document: NpmDocument; repository: NpmRepository; since: string; commits: CommitReaders; };

/** The commit readers of a tag release: the commit a tag names, read from GitHub, and the clone's when it holds the tag. */
export type TagCommits = { commitOf: (repository: string, ref: string) => string | null; tagCommit?: (tag: string) => string | null; };

/** The GitHub Releases of a tag repository, the repository, the window's start and its commit readers. */
export type TagReleasesFromOptions = { rows: ReleaseListing[]; repository: Repository; since: string; commits: TagCommits; };

/** A release's publish time, its known commit, and the lookups that place it when the commit is not known. */
export type ResolveCommitOptions = { publishedAt: string | undefined; since: string; known: string | undefined; lookups: (() => string | null)[]; };

/** The Release notes of a package's promotions, the version `latest` names and the package they are named for. */
export type PromotionRecordsOptions = { releases: ReleaseListing[]; latest: string | null; npmPackage: string; };

/** The merge of a pull request as GitHub gives it: its merge commit and when it merged. */
export type MergeRead = { mergeCommit: { oid?: string } | null; mergedAt: string | null } | null;

/** A pull request GitHub names as closing a regression row, with the repository it is in when GitHub names one. */
export type ClosingReference = { number: number; repository?: { name: string; owner: { login: string; }; }; };

/** The merge of the pull request `number` of `repository`, as GitHub gives it. */
export type MergeReader = (repository: string, number: number) => MergeRead;

/** The fix of a regression row: the merge commit that closed it and when it merged, `null` when none does. */
export type FixOutcome = { fixCommit: string | null; fixMergedAt: string | null; };

/** The merge commit of a pull request that is in the repository and merged, with the time it merged. */
export type FixedBy = { fixCommit: string; fixMergedAt: string | null; };

/** One pull request that closed a regression row, the repository the row is in, and how its merge is read. */
export type FixByReferenceOptions = { repo: string; reference: ClosingReference; mergeOf: MergeReader; };

/** A package's document in the npm registry, as far as its versions are read. */
export type NpmDocument = { versions?: Record<string, NpmVersion>; time?: Record<string, string> };

/** One version of a registry document. `deprecated` is the message, when it has one. */
export type NpmVersion = { deprecated?: unknown; gitHead?: string };

/** One GitHub Release as the list reads it. */
export type ReleaseListing = { tag_name?: string; draft?: boolean; published_at?: string } & Partial<{ body: string | null }>;

/** The registry's attestations of one version. */
export type Attestations = { attestations?: unknown };

/** One attestation, down to the statement it carries. */
export type Attestation = { predicateType?: unknown; bundle?: { dsseEnvelope?: { payload?: unknown } } };

/** A provenance statement, down to the dependencies it resolved. */
export type ProvenanceStatement = { predicate?: { buildDefinition?: { resolvedDependencies?: unknown } } };

/** One resolved dependency of a provenance statement. */
export type ResolvedDependency = { digest?: { gitCommit?: unknown } };

/** A `regression` row as the label read answers it. */
export type RegressionListing = { number: number; createdAt: string; closedByPullRequestsReferences?: { nodes?: ClosingReference[] } } & Partial<{ closedAt: string | null }>;

/** A `regression` row with its closing pull requests as a list. */
export type RegressionRow = Omit<RegressionListing, "closedByPullRequestsReferences"> & { closedByPullRequestsReferences: ClosingReference[] };

/** A merged pull request as the list read answers it. */
export type MergedListing = { number: number; mergedAt: string; files?: { path: string }[] } & Partial<{ mergeCommit: { oid?: string } | null; body: string | null }>;

/** One page of a comparison of two commits. */
export type ComparedPage = { status: string; commits: { sha: string }[] };

/** A Release that names its tag. */
export type TaggedRelease = ReleaseListing & { tag_name: string };
