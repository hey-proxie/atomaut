/**
 * The pages of a commit's check list (HEY-329): the query for a later page, the cap, and the step that joins a page to the ones before it.
 *
 * GITHUB KEEPS EVERY RUN OF A HEAD IN ITS ROLLUP, so a head whose workflows ran a few times holds more than the 100 one page carries, and the newest `gate` can be on the second. A LATER PAGE IS ASKED BY COMMIT, not by pull request: the head
 * can move between two calls, and page two would then be another commit's. Each caller passes its own node fields, so a later page has the shape of its first.
 *
 * @module
 */
import { GhFailure } from "../gh.ts";

/** The most pages of one check list that are read: a commit with more checks than these hold is read in part, and says so. */
export const MAX_ROLLUP_PAGES = 10;

/** A check list as GraphQL answers it: its checks, and whether another page follows. */
export type Contexts = Readonly<{ pageInfo?: Readonly<{ hasNextPage?: boolean; endCursor?: string | null }>; nodes?: readonly unknown[] }>;

/** The check list as far as it was read, and why it stops short of the whole (null when it is whole). */
export type ReadRollup = Readonly<{ contexts: Contexts; cut: string | null }>;

/** The query for the page of a commit's check list after `$cursor`, asking `nodeFields` of each check. */
export const laterPageQuery = (nodeFields: string): string => `query($owner: String!, $repo: String!, $oid: GitObjectID!, $cursor: String!) { repository(owner: $owner, name: $repo) { object(oid: $oid) {
  ... on Commit { statusCheckRollup { contexts(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes {${nodeFields}} } } }
} } }`;

/** The `gh` arguments that ask `query`, a {@link laterPageQuery}, for the page of `named`'s repository that `at` names: the commit's `oid` and the `cursor` to read after. */
export const laterPageArguments = (query: string, named: Readonly<{ owner: string; name: string }>, at: Readonly<{ oid: string; cursor: string }>): string[] =>
  ["api", "graphql", "-f", `query=${query}`, "-f", `owner=${named.owner}`, "-f", `repo=${named.name}`, "-f", `oid=${at.oid}`, "-f", `cursor=${at.cursor}`];

/** The check list that begins with `first`, every later page read through `read` (`gh`'s answer to the page after a cursor). It never rejects: a list that cannot be completed is answered as far as it was read, with why. */
export async function readRestOfRollup(first: Contexts, read: (cursor: string) => Promise<string>): Promise<ReadRollup> {
  let soFar: ReadRollup = { contexts: first, cut: null };
  for (let pages = 1; soFar.cut === null && hasNextPage(soFar.contexts); pages++) soFar = await onePageMore(soFar.contexts, pages, read);
  return soFar;
}

/** `contexts`, of `pages` pages, with the next one read through `read`, or as it is with why that page could not be had. */
async function onePageMore(contexts: Contexts, pages: number, read: (cursor: string) => Promise<string>): Promise<ReadRollup> {
  try {
    return { contexts: joinedPage(contexts, await read(nextCheckCursor(contexts, pages))), cut: null };
  } catch (error) {
    return { contexts, cut: cutWords(error) };
  }
}

/** The whole check list that begins with `contexts` (of `pages` pages), every later page read through `read` without yielding. THROWS when it cannot be completed. */
export function wholeRollup(contexts: Contexts, read: (cursor: string) => string, pages = 1): Contexts {
  if (!hasNextPage(contexts)) return contexts;
  return wholeRollup(joinedPage(contexts, read(nextCheckCursor(contexts, pages))), read, pages + 1);
}

const hasNextPage = (contexts: Contexts): boolean => contexts.pageInfo?.hasNextPage === true;

/** The cursor to read the page after `contexts` by, `pages` having been read. THROWS, with why the list cannot be completed, at the cap and for a page that names no cursor. */
function nextCheckCursor(contexts: Contexts, pages: number): string {
  if (pages >= MAX_ROLLUP_PAGES) throw new Error(`it is longer than the ${MAX_ROLLUP_PAGES} pages read`);
  const endCursor = contexts.pageInfo?.endCursor;
  if (typeof endCursor !== "string" || endCursor === "") throw new Error("GitHub says another page follows and names no cursor for it");
  return endCursor;
}

/** `contexts` with the page `answer` (the text `gh` printed) joined to it. THROWS for an answer of another shape. */
function joinedPage(contexts: Contexts, answer: string): Contexts {
  const page = JSON.parse(answer)?.data?.repository?.object?.statusCheckRollup?.contexts;
  if (!Array.isArray(page?.nodes) || typeof page.pageInfo?.hasNextPage !== "boolean") throw new Error("a later page was not in the answer");
  return { pageInfo: page.pageInfo, nodes: [...(contexts.nodes ?? []), ...page.nodes] };
}

/** The words for a check list that stops short of the whole because of `error`: its first line, or, for a failed `gh`, the first line of what it printed on stderr, since its message opens with the whole command. */
const cutWords = (error: unknown): string => `the check list could not be read whole: ${reasonOf(error).trim().split("\n")[0]}`;

/** What `error` says went wrong. */
function reasonOf(error: unknown): string {
  if (error instanceof GhFailure && error.stderr.trim() !== "") return error.stderr;
  return error instanceof Error ? error.message : String(error);
}
