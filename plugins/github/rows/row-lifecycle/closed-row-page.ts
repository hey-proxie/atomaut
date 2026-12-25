/**
 * A refused `run` THROWS, and so does every shape of answer this does not recognise: the list is the only thing that can tell a complete board read from a partial one.
 */
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { ClosedRowPage } from "../../../../src/plugins/contracts/code-host-rows-closing.ts";

/**
 * The GraphQL query `closedRowsPageQuery` sends. `projectItems(first: 10)` is `readRowsOffBoard`'s
 * own page size for the same question ("has this row ever carried more than ten Project memberships" is
 * not a case this repo has), and `closedRowsPageFromRead` refuses rather than guesses when it is not enough.
 */
export const CLOSED_ROWS_QUERY = `
  query($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      issues(states: CLOSED, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          projectItems(first: 10) { totalCount nodes { project { number } } }
        }
      }
    }
  }
`;

/**
 * One page of the closed rows on project `projectNumber` of `owner/name`, from the cursor `after` (`null` for the first).
 * @param page the page to read
 * @param page.owner the repository's owner
 * @param page.name the repository's name
 * @param page.after the cursor of the page before, or null for the first page
 * @param page.projectNumber the Project the rows must be on
 * @param page.run the executor that runs `gh`
 */
export function closedRowPageOf({ owner, name, after, projectNumber, run }: { owner: string; name: string; after: string | null; projectNumber: number; run: RowsRun }): ClosedRowPage {
  return closedRowsPageFromRead(run(closedRowsPageQuery({ owner, name, after })), projectNumber);
}

/**
 * `closedRowsPageQuery`'s response, parsed -- ONE PAGE, filtered to this Project and never trusted
 * past the shape it declares.
 *
 * THROWS on every shape it does not recognise, `closedRowsFromRead`'s discipline before it and for the
 * same reason: this list is the only thing that can tell a complete board read from a partial one, so a
 * list this function had to guess at would make the floor report clean over a population it never
 * established. That now includes PER-ISSUE membership: an issue whose `projectItems` page came back
 * shorter than its `totalCount`, with none of the fetched entries naming this Project, is one this read
 * cannot call either "on the board" or "not on the board" -- and guessing either way is the exact defect
 * the floor exists to catch, so it refuses instead.
 *
 * @param raw `gh`'s stdout for one page
 * @param projectNumber the Project this pass narrows to
 */
export function closedRowsPageFromRead(raw: string, projectNumber: number): ClosedRowPage {
  const parsed = parsedPageOf(raw);
  refuseErroredPage(parsed);
  const connection = issueConnectionOf(parsed);
  const numbers = connection.nodes.map((entry: unknown, index: number) => numberIfOnProject(entry, index, projectNumber))
    .filter((n): n is number => n !== null);
  return {
    numbers,
    hasNextPage: connection.hasNextPage === true,
    endCursor: typeof connection.endCursor === "string" ? connection.endCursor : null,
  };
}

function refuseErroredPage(parsed: unknown): void {
  const errors = (parsed as { errors?: unknown })?.errors;
  if (errors) {
    throw new Error(`settle-closed-rows: the closed-row page came back with errors -- refusing to guess. `
      + `Got: ${JSON.stringify(errors).slice(0, 300)}`);
  }
}

function issueConnectionOf(parsed: unknown) {
  const issues = (parsed as { data?: { repository?: { issues?: unknown } } })?.data?.repository?.issues;
  const nodes = (issues as { nodes?: unknown, pageInfo?: { hasNextPage?: unknown, endCursor?: unknown } });
  if (!nodes || !Array.isArray(nodes.nodes) || typeof nodes.pageInfo?.hasNextPage !== "boolean") {
    throw new Error(`settle-closed-rows: the closed-row page was not the expected shape -- refusing to `
      + `guess. Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  return { nodes: nodes.nodes, hasNextPage: nodes.pageInfo.hasNextPage, endCursor: nodes.pageInfo.endCursor };
}

function numberIfOnProject(entry: unknown, index: number, projectNumber: number): number | null {
  const node = numberedNodeOf(entry, index);
  const items = projectItemsOf(node.number, node.projectItems);
  const onThisProject = items.nodes.some(
    (item: { project?: { number?: unknown; }; }) => item?.project?.number === projectNumber);
  if (!onThisProject) refuseIncompleteMembership(node.number, items, projectNumber);
  return onThisProject ? node.number : null;
}

function refuseIncompleteMembership(number: number, items: { nodes: unknown[]; totalCount: number }, projectNumber: number): void {
  const isComplete = items.nodes.length >= items.totalCount;
  if (!isComplete) {
    throw new Error(`settle-closed-rows: #${number}'s Project membership could not be read `
      + `completely -- it carries more project items than this page fetched and none of the fetched `
      + `ones name Project ${projectNumber}, so this read cannot tell whether it is on this board. `
      + `Refusing to guess.`);
  }
}

function numberedNodeOf(entry: unknown, index: number) {
  const node = (entry as { number?: unknown, projectItems?: { totalCount?: unknown, nodes?: unknown } });
  if (typeof node?.number !== "number") {
    // eslint-disable-next-line unicorn/prefer-type-error -- callers read this message as a plain Error, as before
    throw new Error(`settle-closed-rows: closed-row page entry ${index} has no number -- refusing to guess. `
      + `Got: ${JSON.stringify(entry).slice(0, 300)}`);
  }
  return { number: node.number, projectItems: node.projectItems };
}

function projectItemsOf(number: number, items: { totalCount?: unknown, nodes?: unknown } | undefined) {
  if (!items || !Array.isArray(items.nodes) || typeof items.totalCount !== "number") {
    throw new Error(`settle-closed-rows: #${number}'s Project membership came back in an `
      + `unexpected shape -- refusing to default it to an empty, complete list. Got: `
      + `${JSON.stringify(items ?? null).slice(0, 300)}`);
  }
  return { nodes: items.nodes, totalCount: items.totalCount };
}

/** `raw` as JSON; THROWS, refusing to guess whether the board read is complete, when it is not JSON. */
function parsedPageOf(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`settle-closed-rows: gh's closed-row page was not JSON -- refusing to guess whether `
      + `the board read is complete. First 200 chars: ${raw.slice(0, 200)}`, { cause: error });
  }
}

/**
 * It walks the cursor of `repository.issues(states: CLOSED)`, because a GitHub search is capped at 1,000 results and a `project:` qualifier does not exist on this connection, so membership is read per issue.
 * It is not `gh pr list`: this pass's population must not depend on any pull request existing.
 * @param page the page to read
 * @param page.owner the repository's owner
 * @param page.name the repository's name
 * @param page.after the cursor of the page before, or null for the first page
 * @returns the argv, so the identity that names the repository is asserted rather than described
 */
export function closedRowsPageQuery({ owner, name, after }: { owner: string; name: string; after: string | null; }): string[] {
  const arguments_ = ["api", "graphql", "-f", `query=${CLOSED_ROWS_QUERY}`, "-F", `owner=${owner}`, "-F", `name=${name}`];
  if (after !== null) arguments_.push("-f", `after=${after}`);
  return arguments_;
}
