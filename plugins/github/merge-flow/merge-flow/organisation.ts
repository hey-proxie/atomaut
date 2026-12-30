import type { AsyncGh, Gh } from "../../index.types.ts";
import { dataOf, dataOfAsync, orElse, orElseAsync } from "./answers.ts";
import { REPOSITORY_FIELDS, repositoryFlowOf } from "./listed-repositories.ts";
import type { ListedRepository } from "./listed-repositories.types.ts";
import type { Listing, OrganisationAnswer, Page, PageStep, PageSteps } from "./organisation.types.ts";

/** The most pages of an organisation's repositories one read asks for (100 each): doctor's plugin checks run under a time limit, so a larger organisation is not listed, and its cloned repositories are read by name. */
const MAX_PAGES = 5;

/** Whether `owner` is a login that is safe to put in a query (no slash, space, quote or backslash). */
const isOwner = (owner: string): boolean => /^[^/\s"\\]+$/.test(owner);

/** The query for one page of organisation `owner`'s repositories, after `after` (null for the first). */
const pageQuery = (owner: string, after: string | null): string =>
  `query { organization(login: "${owner}") { repositories(first: 100${after === null ? "" : `, after: ${JSON.stringify(after)}`}) { pageInfo { hasNextPage endCursor } nodes { ${REPOSITORY_FIELDS} } } } }`;

/**
 * EVERY REPOSITORY OF ORGANISATION `owner`, with its merge flow (A11-274), so a repository no clone and no list names is read too: a new one is listed the day it is made. One call per hundred repositories. "not an organisation"
 * where GitHub finds no organisation by that login (a user's account), and null where the listing could not be read whole: a page that failed is never read as a shorter list.
 * @param owner the organisation's login
 * @param run the `gh` runner the pages are read through
 */
export function readOrganisationFlows(owner: string, run: Gh): readonly ListedRepository[] | "not an organisation" | null {
  if (!isOwner(owner)) return null;
  const steps = organisationPages(owner);
  return orElse(() => listingOf(steps, run), null);
}

/** The listing `steps` come to, each page read through `run`. THROWS for a read that fails. */
function listingOf(steps: PageSteps, run: Gh): Listing | null {
  let next = steps.next();
  while (!next.done) next = steps.next(dataOf(run, next.value));
  return next.value;
}

function* organisationPages(owner: string): PageSteps {
  const listed: ListedRepository[] = [];
  let step: PageStep = { after: null };
  for (let page = 0; page < MAX_PAGES && "after" in step; page += 1) step = yield* readPage(owner, step.after, listed);
  return "finished" in step ? step.finished : null;
}

/** One page of `owner`'s listing, asked after the cursor `after` and added to `listed`: the listing when this page ends it or could not be read, else the cursor of the next page. */
function* readPage(owner: string, after: string | null, listed: ListedRepository[]): Generator<string, PageStep, Record<string, unknown> | null> {
  const read = pageOf(owner, yield pageQuery(owner, after));
  if (read === null || read === "not an organisation") return { finished: read };
  listed.push(...read.listed);
  return read.after === undefined ? { finished: listed } : { after: read.after };
}

/**
 * The page in `data`, an answer of {@link pageQuery}.
 * @param owner the organisation's login
 * @param data the answer's `data`, or null when there is none
 */
function pageOf(owner: string, data: Record<string, unknown> | null): Page | null {
  if (data !== null && data.organization === null) return "not an organisation";
  const repositories = (data?.organization as OrganisationAnswer | undefined)?.repositories;
  if (!Array.isArray(repositories?.nodes)) return null;
  const listed: ListedRepository[] = [];
  for (const node of repositories.nodes) {
    if (typeof node?.name !== "string") return null;
    listed.push({ repository: `${owner}/${node.name}`, archived: node.isArchived === true, flow: repositoryFlowOf(node) });
  }
  if (repositories.pageInfo?.hasNextPage !== true) return { listed, after: undefined };
  return typeof repositories.pageInfo.endCursor === "string" ? { listed, after: repositories.pageInfo.endCursor } : null;
}

/**
 * {@link readOrganisationFlows} without holding the process still (A11-395): the pages are read one after the other.
 * @param owner the organisation's login
 * @param run the async `gh` runner the pages are read through
 */
export async function readOrganisationFlowsAsync(owner: string, run: AsyncGh): Promise<readonly ListedRepository[] | "not an organisation" | null> {
  if (!isOwner(owner)) return null;
  const steps = organisationPages(owner);
  return orElseAsync(() => listingOfAsync(steps, run), null);
}

/** {@link listingOf} of `steps` through `run`, without holding the process still: the pages are read one after the other. */
async function listingOfAsync(steps: PageSteps, run: AsyncGh): Promise<Listing | null> {
  let next = steps.next();
  while (!next.done) next = steps.next(await dataOfAsync(run, next.value));
  return next.value;
}
