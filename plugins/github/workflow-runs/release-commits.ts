/**
 * Which commits a repository's published releases hold (code host contract 5.11, HEY-469): one page of its releases (and, where a full page holds only drafts and prereleases, GitHub's latest release), and each commit compared with the newest few of them, newest first, until one holds it. Null is "could not ask": a list `gh` refuses or one of another
 * shape. An answer for one commit and one release never changes, so it is kept for the life of the reader: a board that keeps asking costs one list call, and a compare only when a new release appears.
 */
import type { ReleasesHolding } from "../../../src/plugins/contracts/code-host-releases.types.ts";
import { GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import type { CommitInReleases, CommitSought, CommitsReader, CommitsSought, Compared, ComparedReleases, Release, ReleaseRunners } from "./release-commits.types.ts";

/** What GitHub prints for an answer of 404. */
const NOT_FOUND = /\(HTTP 404\)/;
/** The releases one page lists. */
const PER_PAGE = 10;
/** The newest published releases a commit is compared with: a release cut from another branch must not hide the one that holds the commit. */
const RELEASES_COMPARED = 3;
/** What a compare of a commit with a release says when the release holds the commit, and when it does not. */
const HOLDS: ReadonlySet<string> = new Set(["ahead", "identical"]);
const LACKS: ReadonlySet<string> = new Set(["behind", "diverged"]);

/** The reader of `readReleasesHolding` over `runners`, keeping what it has compared. */
export function createReleaseCommitsReader(runners: ReleaseRunners): CommitsReader {
  const compared: ComparedReleases = new Map();
  return async (repository, commits) => {
    const tags = await publishedTags(repository, runners.listing);
    return tags === null ? null : holdingOf({ repository, commits, tags }, runners.compare, compared);
  };
}

/** What the releases of `sought` (its `tags`) say of each of its commits, through `gh`, keeping each compare in `compared`. */
async function holdingOf(sought: CommitsSought, gh: AsyncGh, compared: ComparedReleases): Promise<ReleasesHolding> {
  const { repository, commits, tags } = sought;
  const found: [string, CommitInReleases][] = [];
  for (const commit of commits) found.push([commit, await inReleases({ repository, commit, tags }, gh, compared)]);
  const commitsThat = (said: CommitInReleases): string[] => found.filter(([, each]) => each === said).map(([commit]) => commit);
  return { publishes: tags.length > 0, held: commitsThat("held"), unread: commitsThat("unread") };
}

/** The tags of the published releases of `repository`, newest first, or null when `gh` cannot say. */
async function publishedTags(repository: string, gh: AsyncGh): Promise<string[] | null> {
  try {
    return await tagsListed(repository, gh);
  } catch {
    return null;
  }
}

/** The tags of the published releases on the first page of `repository`, or GitHub's latest when a full page holds none; null for an answer of another shape. THROWS what `gh` throws, and a parse error. */
async function tagsListed(repository: string, gh: AsyncGh): Promise<string[] | null> {
  const listed: unknown = JSON.parse(await gh(["api", `repos/${repository}/releases?per_page=${PER_PAGE}`]));
  if (!Array.isArray(listed) || !listed.every(isRelease)) return null;
  const tags = publishedOf(listed);
  return tags.length === 0 && listed.length === PER_PAGE ? latestTag(repository, gh) : tags;
}

/** The tags of the releases of `listed` that are neither drafts nor prereleases, newest first. PURE. */
const publishedOf = (listed: readonly Release[]): string[] => listed.filter(({ draft, prerelease }) => !draft && !prerelease)
  .toSorted((a, b) => Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? ""))
  .map((release) => release.tag_name);

/** The tag of the latest published release of `repository`, as the one item of a list; none for GitHub's 404, and null for another shape. THROWS any other failure of `gh`. */
async function latestTag(repository: string, gh: AsyncGh): Promise<string[] | null> {
  try {
    const latest: unknown = JSON.parse(await gh(["api", `repos/${repository}/releases/latest`]));
    return isRelease(latest) ? [latest.tag_name] : null;
  } catch (error) {
    if (error instanceof GhFailureError && NOT_FOUND.test(error.stderr)) return [];
    throw error;
  }
}

/** Whether `release`, one of GitHub's answer, has what the read takes from it. PURE. */
function isRelease(release: unknown): release is Release {
  const { tag_name: tag, draft, prerelease } = (release ?? {}) as Record<string, unknown>;
  return typeof tag === "string" && typeof draft === "boolean" && typeof prerelease === "boolean";
}

/** What the newest releases of `sought` (its `repository`, `commit` and `tags`) say of its commit, through `gh`, keeping each answer in `compared`. */
async function inReleases(sought: CommitSought, gh: AsyncGh, compared: ComparedReleases): Promise<CommitInReleases> {
  const { repository, commit, tags } = sought;
  const answers: (boolean | null)[] = [];
  for (const tag of tags.slice(0, RELEASES_COMPARED)) {
    answers.push(await keptHoldsOf({ repository, commit, tag }, gh, compared));
    if (answers.at(-1) === true) return "held";
  }
  return answers.includes(null) ? "unread" : "not-held";
}

/** {@link holdsOf} of `each`, answered from `compared` when it was read before, and kept there when `gh` says. */
async function keptHoldsOf(each: Compared, gh: AsyncGh, compared: ComparedReleases): Promise<boolean | null> {
  const key = `${each.repository} ${each.commit} ${each.tag}`;
  const holds = compared.get(key) ?? await holdsOf(each, gh);
  if (holds !== null) compared.set(key, holds);
  return holds;
}

/** Whether the release `tag` of `repository` holds `commit`, or null when `gh` cannot say. */
async function holdsOf({ repository, commit, tag }: Compared, gh: AsyncGh): Promise<boolean | null> {
  try {
    const printed = await gh(["api", `repos/${repository}/compare/${encodeURIComponent(commit)}...${encodeURIComponent(tag)}`, "--jq", ".status"]);
    return saidBy(printed.trim());
  } catch {
    return null;
  }
}

/** Whether a compare of status `status` says the release holds the commit, or null for a status of another kind. PURE. */
function saidBy(status: string): boolean | null {
  if (HOLDS.has(status)) return true;
  return LACKS.has(status) ? false : null;
}
