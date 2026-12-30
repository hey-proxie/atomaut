import type { AsyncGh } from "../../index.types.ts";
import { presentedPull } from "../present-pull.ts";
import type { Clock, PullNode, PullRead, RepositorySnapshot } from "../pull-snapshot.types.ts";
import { laterPageArguments, readRestOfRollup } from "../rollup-pages.ts";
import { CHECKS_QUERY, FILES_QUERY, LIST_QUERY, ONE_QUERY } from "./queries.ts";
import type { FilesAnswer, FilesReadOptions, OpenPage, OpenPageReader, PageInfoLike, ParsedRepository, PullReadOptions, PullsAnswer, RepositoryReadOptions, RepositoryReads } from "./reads.types.ts";
import { markRequired } from "./required-checks.ts";

export const MAX_PAGES = 20;

const isPresent = (file: unknown): boolean => file !== null && typeof file === "object";

const isPullNode = (node: unknown): node is PullNode => node !== null && typeof node === "object" && Number.isSafeInteger((node as PullNode).number) && typeof (node as PullNode).state === "string";

/**
 * What is read of GitHub, through `gh`: a repository's open pull requests, one pull request by its number, and a page of a pull request's changed files. Each answers null (the last rejects) for what GitHub does not say.
 * @param gh the asynchronous executor each `gh` call goes through
 * @param now the clock, in ms, that says when a snapshot was taken
 */
export function readsOf(gh: AsyncGh, now: Clock): RepositoryReads {
  return {
    repository: (repository) => snapshotOfRepository({ gh, repository, now }),
    one: (repository, number) => readOnePull({ gh, repository, number }),
    files: (repository, number, cursor) => readMoreFiles({ gh, repository, number, cursor }),
  };
}

async function snapshotOfRepository({ gh, repository, now }: RepositoryReadOptions): Promise<RepositorySnapshot | null> {
  const parsed = repositoryOf(repository);
  if (parsed === null) return null;
  return snapshotOrNull(repository, (after) => readOpenPage(gh, parsed, after), now);
}

async function readOpenPage(gh: AsyncGh, parsed: ParsedRepository, after: string | null): Promise<OpenPage> {
  const answer: PullsAnswer | null = JSON.parse(await gh(["api", "graphql", "-f", `query=${LIST_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, ...(after === null ? [] : ["-f", `after=${after}`])]));
  const repository = answer?.data?.repository;
  const list = repository?.pullRequests;
  if (typeof repository?.isPrivate !== "boolean" || !Array.isArray(list?.nodes)) throw new TypeError("the open pull requests were not in the answer");
  if (!list.nodes.every(isPullNode)) throw new Error("a pull request of the open list could not be read");
  const next = nextCursorOf(list.pageInfo);
  const nodes: PullNode[] = await Promise.all(list.nodes.map((node) => wholeNode(gh, parsed, node)));
  return { flow: { private: repository.isPrivate, mergeBot: isPresent(repository.bot) }, nodes, next };
}

async function readOnePull({ gh, repository, number }: PullReadOptions): Promise<PullRead | null> {
  const parsed = repositoryOf(repository);
  if (parsed === null) return null;
  return pullReadOrNull(gh, parsed, number);
}

async function readMoreFiles({ gh, repository, number, cursor }: FilesReadOptions): Promise<unknown> {
  const parsed = repositoryOf(repository);
  if (parsed === null) throw new Error(`${repository} is not owner/name`);
  const answer: FilesAnswer | null = JSON.parse(await gh(["api", "graphql", "-f", `query=${FILES_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, "-F", `number=${number}`, "-f", `cursor=${cursor}`]));
  return answer?.data?.repository?.pullRequest?.files;
}

/** The snapshot of `repository` that `readPage` reads page by page, or null when GitHub will not answer, and the next sweep asks again. `now` says when the snapshot was taken. */
async function snapshotOrNull(repository: string, readPage: OpenPageReader, now: Clock): Promise<RepositorySnapshot | null> {
  try {
    return await snapshotOf(repository, readPage, now);
  } catch (error) {
    void error;
    return null;
  }
}

/** The snapshot of `repository` that `readPage` reads, up to {@link MAX_PAGES} pages, taken at `now`. THROWS when a page cannot be read. */
async function snapshotOf(repository: string, readPage: OpenPageReader, now: Clock): Promise<RepositorySnapshot | null> {
  const pulls = new Map<number, PullNode>();
  let last: OpenPage | null = null;
  for (let page = 0; page < MAX_PAGES && last?.next !== null; page++) {
    last = await readPage(last === null ? null : last.next);
    for (const node of last.nodes) pulls.set(node.number, node);
  }
  return last === null ? null : { repository, at: now(), complete: last.next === null, flow: last.flow, pulls };
}

/** The read of pull request `number` of the repository `parsed` through `gh`, or null when GitHub gives no reading. */
async function pullReadOrNull(gh: AsyncGh, parsed: ParsedRepository, number: number): Promise<PullRead | null> {
  try {
    return await readPullNode(gh, parsed, number);
  } catch (error) {
    void error;
    return null;
  }
}

/** The pull request `number` of the repository `parsed` as `gh` reads it, or null for an answer that is not a whole pull request. THROWS for an answer that does not parse. */
async function readPullNode(gh: AsyncGh, parsed: ParsedRepository, number: number): Promise<PullRead | null> {
  const answer: PullsAnswer | null = JSON.parse(await gh(["api", "graphql", "-f", `query=${ONE_QUERY}`, "-f", `owner=${parsed.owner}`, "-f", `repo=${parsed.name}`, "-F", `number=${number}`]));
  const repository = answer?.data?.repository;
  const node: unknown = repository?.pullRequest;
  if (!isPullNode(node) || typeof repository?.isPrivate !== "boolean") return null;
  return { node: await wholeNode(gh, parsed, node), flow: { private: repository.isPrivate, mergeBot: isPresent(repository.bot) } };
}

/** `node`, read through `gh` from the repository `parsed`, with its whole check list and `isRequired` marked on it, so a required check of a later page is marked too. */
async function wholeNode(gh: AsyncGh, parsed: ParsedRepository, node: PullNode): Promise<PullNode> {
  return markRequired(presentedPull(await withEveryCheck(gh, parsed, node)));
}

/** `node` with the later pages of its head's check list read into it through `gh` from `parsed`. A list that cannot be completed keeps what was read, stays cut and says why in `rollupCut`; it never rejects, so one pull request never blanks its repository. */
async function withEveryCheck(gh: AsyncGh, parsed: ParsedRepository, node: PullNode): Promise<PullNode> {
  const commit = node.commits?.nodes?.[0]?.commit;
  const rollup = commit?.statusCheckRollup;
  if (rollup?.contexts?.pageInfo?.hasNextPage !== true) return node;
  const { contexts, cut } = await readRestOfRollup(rollup.contexts, (cursor) => gh(laterPageArguments(CHECKS_QUERY, parsed, { oid: String(commit?.oid), cursor })));
  return { ...node, ...(cut !== null && { rollupCut: cut }), commits: { nodes: [{ commit: { ...commit, statusCheckRollup: { ...rollup, contexts } } }] } };
}

/** The cursor of the page after this one, or null when `pageInfo` says none follows. THROWS for a `pageInfo` that does not say, or says another page follows and names no cursor to read it by. */
function nextCursorOf(pageInfo: PageInfoLike = {}): string | null {
  const { hasNextPage, endCursor } = pageInfo;
  if (typeof hasNextPage !== "boolean") throw new TypeError("the open list does not say whether another page follows");
  if (!hasNextPage) return null;
  if (typeof endCursor !== "string") throw new TypeError("the open list has another page and names no cursor for it");
  return endCursor;
}

/**
 * The owner and name of a repository written `owner/name`, or null for any other text.
 * @param repository the text to read, as `owner/name`
 */
function repositoryOf(repository: string): ParsedRepository | null {
  const match = /^([^/\s"\\]+)\/([^/\s"\\]+)$/.exec(repository);
  return match === null ? null : { owner: match[1], name: match[2] };
}
