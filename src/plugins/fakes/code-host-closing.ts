// @ts-check
import type { ClosedRowPage, DeclaredRow, PullHeadRead, RowsClosing } from "../contracts/code-host-rows-closing.types.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakeClosing = {
  /** The headers-and-body text the rate-limit read answers. */
  rateLimitDump: string;
  /** The merge commit of a pull request, by number; absent is a merge GitHub gave none for. */
  mergeShas: Map<number, string>;
  /** When a row was last reopened, by number; absent is a row never reopened. */
  reopenedAt: Map<number, string>;
  /** The epic above a row, by number; absent is a row with no parent. */
  parents: Map<number, number>;
  /** The base branch of a pull request, by number; absent is `main`. */
  baseRefNames: Map<number, string>;
  /** The files of other repositories, by `owner/name:path` (or `owner/name:path@ref` for a file at a commit), as the consumer-declaration check reads them. */
  consumerFiles: Map<string, string>;
  /** The pages of closed rows on the project, in the order they are read (or the error reading one throws); null derives one page from the world's closed rows that are on the board. */
  closedRowPages: (ClosedRowPage | Error)[] | null;
  /** How many pages were read so far, and the cursors they were asked from. */
  pagesRead: (string | null)[];
  /** The rows a close was refused for, by number, and the error each throws. */
  closeRefusals: Map<number, Error>;
  /** The sub-issue edges made, as `[parent, child]`. */
  subIssues: [number, number][];
};

export const emptyClosing = (): FakeClosing => ({ rateLimitDump: "HTTP/2.0 200 OK\nX-Ratelimit-Used: 7\nX-Ratelimit-Reset: 1700000000\n\n{}", mergeShas: new Map(), reopenedAt: new Map(), parents: new Map(),
  baseRefNames: new Map(), consumerFiles: new Map(), closedRowPages: null, pagesRead: [], closeRefusals: new Map(), subIssues: [] });

/**
 * Whether `repo` names the world's own repository: by name, by `gh`'s own placeholder, or by naming none.
 * @param world the seeded world, with its own repository
 * @param repo the repository a read names, if it names one
 */
const isHome = (world: FakeRowsWorld, repo: string | undefined): boolean => [undefined, "", "{owner}/{repo}", world.repo].includes(repo);

/**
 * The row `repo#number`, in this repository's world or among the foreign rows; `null` when the world holds none.
 * @param world the seeded world
 * @param repo the repository the row is in
 * @param number the row's number
 */
const findRow = (world: FakeRowsWorld, repo: string | undefined, number: number): FakeRow | null =>
  (isHome(world, repo) ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`)) ?? null;

const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

const declaredOf = (world: FakeRowsWorld, row: FakeRow): DeclaredRow =>
  ({ number: row.number, state: row.state, labels: [...row.labels], reopenedAt: world.tail.closing.reopenedAt.get(row.number) ?? null });

const buildOf = (world: FakeRowsWorld, row: FakeRow) =>
  ({ number: row.number, title: row.title, body: row.body, labels: [...row.labels], milestone: row.milestone?.title ?? null, parent: world.tail.closing.parents.get(row.number) ?? null });

const pullOf = (world: FakeRowsWorld, number: number | string) => {
  const pull = world.pulls.get(Number(number));
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return pull;
};

/**
 * The shape of GitHub's own answers (a page that is not JSON, a comment-less reply) is the plugin's to test, not the fake's.
 * @param world the seeded world the operations act on
 */
export const closingOperations = (world: FakeRowsWorld): Pick<CodeHostRows, keyof RowsClosing> => ({ ...closingReads(world), ...closingWrites(world) });

/**
 * The writes: a close, a row filed, an edge made.
 * @param world the seeded world the writes change
 */
function closingWrites(world: FakeRowsWorld): Pick<CodeHostRows, "closeCompletedRow" | "fileRowInMilestone" | "addBlockedByEdge" | "addSubIssueTo"> {
  return {
    closeCompletedRow: (request) => closeRowIn(world, request),
    fileRowInMilestone: (request) => fileRowIn(world, request),
    ...edgeWrites(world),
  };
}

function edgeWrites(world: FakeRowsWorld): Pick<CodeHostRows, "addBlockedByEdge" | "addSubIssueTo"> {
  return {
    addBlockedByEdge: ({ repo, row, blocker }) => {
      rowIn(world, repo, row).blockedBy.push(blocker);
    },
    addSubIssueTo: ({ repo, parent, child }) => {
      rowIn(world, repo, child);
      world.tail.closing.subIssues.push([parent, child]);
    },
  };
}

function closeRowIn(world: FakeRowsWorld, { repo, row, comment }: Parameters<CodeHostRows["closeCompletedRow"]>[0]): void {
  const refusal = world.tail.closing.closeRefusals.get(row);
  if (refusal !== undefined) throw refusal;
  const held = rowIn(world, repo, row);
  held.comments.push({ id: world.takeCommentId(), body: comment, createdAt: iso(world) });
  held.state = "CLOSED";
  held.closedAt = iso(world);
  world.calls.push(`closeCompletedRow #${row}`);
}

function fileRowIn(world: FakeRowsWorld, { repo, title, body, labels, milestone }: Parameters<CodeHostRows["fileRowInMilestone"]>[0]): number {
  const number = world.takeNumber();
  const row: FakeRow = { number, title, body, state: "OPEN", labels: [...labels], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null,
    milestone: milestone === null ? null : { number: 0, title: milestone, description: null, dueOn: null } };
  if (isHome(world, repo)) world.rows.set(number, row);
  else world.foreignRows.set(`${repo}#${number}`, row);
  return number;
}

function rowIn(world: FakeRowsWorld, repository: string | undefined, number: number): FakeRow {
  const row = findRow(world, repository, number);
  if (row === null) throw new Error(`the fake holds no row ${repository ?? world.repo}#${number}`);
  return row;
}

/**
 * The reads of a row, of a merged pull request's closing references and of the claim checks.
 * @param world the seeded world the reads answer from
 */
function closingReads(world: FakeRowsWorld): Omit<Pick<CodeHostRows, keyof RowsClosing>, keyof ReturnType<typeof closingWrites>> {
  return { ...rowReadsOf(world), ...declaredReadsOf(world), ...pullReadsOf(world) };
}

function rowReadsOf(world: FakeRowsWorld): Pick<CodeHostRows, "rowNumberStateAndLabelsOf" | "rowStateAndLabelsOf" | "commentsOfRowIn" | "rowWithCommentsOf" | "claimedRowsWithComments"> {
  return {
    rowNumberStateAndLabelsOf: ({ repo, number }) => rowSummaryIn(world, repo, number),
    rowStateAndLabelsOf: ({ repo, number }) => rowStateIn(world, repo, number),
    commentsOfRowIn: ({ repo, number }) => commentsIn(world, repo, number),
    rowWithCommentsOf: ({ repo, number }) => rowWithCommentsIn(world, repo, number),
    claimedRowsWithComments: (request) => claimedRowsIn(world, request),
  };
}

function declaredReadsOf(world: FakeRowsWorld): Pick<CodeHostRows, "declaredRowOf" | "declaredBuildRowOf" | "buildRowOf" | "isPullRequestNumber"> {
  return {
    declaredRowOf: ({ repo, number }) => declaredRowIn(world, repo, number),
    declaredBuildRowOf: ({ repo, number }) => declaredBuildIn(world, repo, number),
    buildRowOf: ({ repo, number }) => buildRowIn(world, repo, number),
    isPullRequestNumber: ({ repo, number }) => isPullRequestNumberIn(world, repo, number),
  };
}

function pullReadsOf(world: FakeRowsWorld): Pick<CodeHostRows, "rateLimitDumpOf" | "mergedPullClosingOf" | "closingRowsOfMergedPull" | "closedRowPageOf" | "headBranchAndForkOf" | "consumerFileTextOf"> {
  return {
    rateLimitDumpOf: () => world.tail.closing.rateLimitDump,
    mergedPullClosingOf: ({ number }) => mergedPullClosingIn(world, number),
    closingRowsOfMergedPull: ({ number }) => closingRowsOfMergedIn(world, number),
    closedRowPageOf: ({ after }) => closedPage(world, after),
    headBranchAndForkOf: ({ number }) => headBranchAndForkIn(world, number),
    consumerFileTextOf: (request) => consumerFileTextIn(world, request),
  };
}

function rowSummaryIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = rowIn(world, repository, number);
  return { number: row.number, state: row.state, labels: [...row.labels] };
}

function rowStateIn(world: FakeRowsWorld, repository: string, number: number) {
  world.calls.push(`rowStateAndLabelsOf ${repository}#${number}`);
  const row = rowIn(world, repository, number);
  return { state: row.state, labels: [...row.labels] };
}

function commentsIn(world: FakeRowsWorld, repository: string, number: number) {
  return rowIn(world, repository, number).comments.map((comment) => ({ id: String(comment.id), body: comment.body, createdAt: comment.createdAt,
    author: comment.author === undefined ? null : { login: comment.author } }));
}

function rowWithCommentsIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = findRow(world, repository, number);
  if (row === null) return null;
  return { state: row.state, labels: [...row.labels], body: row.body, comments: row.comments.map((comment) => ({ id: String(comment.id), url: `https://github.com/${repository}/issues/${number}#issuecomment-${comment.id}`,
    body: comment.body, createdAt: comment.createdAt })) };
}

function claimedRowsIn(world: FakeRowsWorld, { repo, label, count, window }: Parameters<CodeHostRows["claimedRowsWithComments"]>[0]) {
  const open = [...(isHome(world, repo) ? world.rows.values() : [...world.foreignRows].filter(([key]) => key.startsWith(`${repo}#`)).map(([, row]) => row))].filter((row) => row.state === "OPEN" && row.labels.includes(label));
  return { total: open.length, rows: open.slice(0, count).map((row) => ({ number: row.number, commentsTotal: row.comments.length,
    comments: row.comments.slice(-window).map((comment) => ({ id: String(comment.id), body: comment.body, createdAt: comment.createdAt, author: { login: comment.author } })) })) };
}

function declaredRowIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = findRow(world, repository, number);
  return row === null ? null : declaredOf(world, row);
}

function declaredBuildIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = findRow(world, repository, number);
  return row === null ? null : { row: declaredOf(world, row), build: buildOf(world, row) };
}

function buildRowIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = findRow(world, repository, number);
  return row === null ? null : buildOf(world, row);
}

function isPullRequestNumberIn(world: FakeRowsWorld, repository: string, number: number): boolean {
  if (isHome(world, repository) && world.pulls.has(number) && !world.rows.has(number)) return true;
  if (findRow(world, repository, number) !== null) return false;
  throw new Error(`GraphQL: Could not resolve to an issue or pull request with the number of ${number}. (repository.issueOrPullRequest)`);
}

function mergedPullClosingIn(world: FakeRowsWorld, number: number | string) {
  return { ...mergedPull(world, number), closing: closingRowsOf(world, number).map(({ entry, row }) => ({ ...declaredOf(world, row), repo: entry.repo ?? null })) };
}

function closingRowsOfMergedIn(world: FakeRowsWorld, number: number) {
  const { mergedAt, headRefName, body, mergeSha } = mergedPull(world, number);
  return { mergedAt, headRefName, body, mergeSha, rows: closingRowsOf(world, number).map(({ row }) => ({ ...declaredOf(world, row), build: buildOf(world, row) })) };
}

function headBranchAndForkIn(world: FakeRowsWorld, number: number): PullHeadRead {
  const pull = pullOf(world, number);
  if (pull.headRefName === "") throw new Error("the PR names no head branch");
  return { branch: pull.headRefName, fork: pull.isCrossRepository === true };
}

function consumerFileTextIn(world: FakeRowsWorld, { repo, path, ref }: Parameters<CodeHostRows["consumerFileTextOf"]>[0]): string {
  const text = world.tail.closing.consumerFiles.get(`${repo}:${path}${ref === undefined ? "" : `@${ref}`}`);
  if (text === undefined) throw new Error(`the fake holds no file ${repo}:${path}${ref === undefined ? "" : `@${ref}`}`);
  return text;
}

/**
 * The rows a pull request resolves as closing, each as the world holds it (the row the pull request's `closes` entry names, else that entry's own labels, open).
 * @param world the seeded world
 * @param number the pull request's number
 */
function closingRowsOf(world: FakeRowsWorld, number: number | string) {
  const pull = pullOf(world, number);
  return (pull.merged ? pull.closes ?? [] : []).map((entry) => {
    const held = findRow(world, entry.repo, entry.number);
    const row = held ?? { number: entry.number, title: entry.title ?? "", body: "", state: "OPEN" as const, labels: entry.labels, milestone: null } as unknown as FakeRow;
    return { entry, row };
  });
}

/**
 * The world's next page of closed rows on the board: a seeded one in order, else every closed boarded row on one page.
 * @param world the seeded world
 * @param after the cursor the page is asked from, or null for the first page
 */
function closedPage(world: FakeRowsWorld, after: string | null): ClosedRowPage {
  const closing = world.tail.closing;
  closing.pagesRead.push(after);
  world.calls.push(`closedRowPageOf ${after ?? "(first)"}`);
  if (closing.closedRowPages === null) return { numbers: [...world.rows.values()].filter((row) => row.state === "CLOSED" && row.onBoard).map((row) => row.number), hasNextPage: false, endCursor: null };
  const page = closing.closedRowPages[closing.pagesRead.length - 1];
  if (page === undefined) throw new Error("the fake holds no further page of closed rows");
  if (Error.isError(page)) throw page;
  return page;
}

function mergedPull(world: FakeRowsWorld, number: number | string) {
  const pull = pullOf(world, number);
  const closing = world.tail.closing;
  return { merged: pull.merged, baseRefName: closing.baseRefNames.get(pull.number) ?? pull.baseRefName ?? "main", mergedAt: pull.mergedAt, headRefName: pull.headRefName || null, body: pull.body,
    mergeSha: closing.mergeShas.get(pull.number) ?? null };
}
