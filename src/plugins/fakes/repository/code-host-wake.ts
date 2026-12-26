// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";
import type { FakeWake } from "./code-host-wake.types.ts";

export const emptyWake = (): FakeWake => ({});

/**
 * Whether `repository` names the world's own repository: by name, by `gh`'s own placeholder, or by naming none.
 * @param world the world a test seeds
 * @param repository the repository named, which may be empty or absent
 */
const isHome = (world: FakeRowsWorld, repository: string | undefined): boolean => [undefined, "", "{owner}/{repo}", world.repo].includes(repository);

const iso = (world: FakeRowsWorld): string => new Date(world.now()).toISOString();

/**
 * The operations act on the world a test seeds and ignore the `run` their caller hands them.
 * @param world the world a test seeds
 */
export function wakeOperations(world: FakeRowsWorld): Pick<CodeHostRows, "titleAndCommentsOf" | "labelNamesOfRow" | "rowStateOf" | "labelsBodyTitleOf" | "closeHomeRowWithComment" | "fileRowWithLabels" | "lastLabelEventOf"
  | "markedCommentsOf" | "isPullQueued" | "pullStateWordOf" | "issueStateAndLabelsOf" | "firstCommentTimeStartingWith" | "ownRunWithin" | "readRestJson"> {
  return { ...rowOperations(world), ...pullAndCommentOperations(world) };
}

function rowOperations(world: FakeRowsWorld): Pick<CodeHostRows, "titleAndCommentsOf" | "labelNamesOfRow" | "rowStateOf" | "labelsBodyTitleOf" | "closeHomeRowWithComment" | "fileRowWithLabels" | "lastLabelEventOf"> {
  return {
    titleAndCommentsOf: (request) => titleAndCommentsOfRow(world, request),
    labelNamesOfRow: ({ repo: repository, number }) => [...rowIn(world, repository, number).labels],
    rowStateOf: ({ number, repo: repository }) => rowIn(world, repository, number).state,
    labelsBodyTitleOf: (request) => labelsBodyTitleOfRow(world, request),
    closeHomeRowWithComment: (request) => closeHomeRowWithComment(world, request),
    fileRowWithLabels: (request) => fileRowWithLabels(world, request),
    lastLabelEventOf: (request) => lastLabelEventOfRow(world, request),
  };
}

function pullAndCommentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "markedCommentsOf" | "isPullQueued" | "pullStateWordOf" | "issueStateAndLabelsOf" | "firstCommentTimeStartingWith" | "ownRunWithin" | "readRestJson"> {
  return {
    markedCommentsOf: ({ number, marker }) => rowIn(world, undefined, number).comments.map((comment) => ({ id: comment.id, login: comment.author ?? "", at: Date.parse(comment.createdAt), marked: comment.body.includes(marker) })),
    isPullQueued: ({ number }) => !Error.isError(world.queue.entries) && world.queue.entries.some((entry) => entry.pull === number),
    pullStateWordOf: (request) => pullStateWordOfPull(world, request),
    issueStateAndLabelsOf: (request) => issueStateAndLabelsOfRow(world, request),
    firstCommentTimeStartingWith: ({ repo: repository, number, prefix }) => rowIn(world, repository, number).comments.find((comment) => comment.body.startsWith(prefix))?.createdAt ?? null,
    readRestJson: refuseRestJson,
    ownRunWithin: () => refuseOwnRunner,
  };
}

function titleAndCommentsOfRow(world: FakeRowsWorld, { repo: repository, number }: Parameters<CodeHostRows["titleAndCommentsOf"]>[0]) {
  const row = rowIn(world, repository, number);
  return { title: row.title, comments: row.comments.map((comment) => ({ id: comment.id, body: comment.body, createdAt: comment.createdAt, author: { login: comment.author } })) };
}

function labelsBodyTitleOfRow(world: FakeRowsWorld, { repo: repository, number }: Parameters<CodeHostRows["labelsBodyTitleOf"]>[0]) {
  const row = rowIn(world, repository, number);
  return { labels: [...row.labels], body: row.body, title: row.title };
}

function closeHomeRowWithComment(world: FakeRowsWorld, { number, comment }: Parameters<CodeHostRows["closeHomeRowWithComment"]>[0]): void {
  const row = rowIn(world, undefined, number);
  row.comments.push({ id: world.takeCommentId(), body: comment, createdAt: iso(world) });
  row.state = "CLOSED";
  row.closedAt = iso(world);
}

function fileRowWithLabels(world: FakeRowsWorld, { title, body, labels }: Parameters<CodeHostRows["fileRowWithLabels"]>[0]): string {
  const number = world.takeNumber();
  world.rows.set(number, { number, title, body, state: "OPEN", labels: [...labels], createdAt: iso(world), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null });
  return `https://github.com/${world.repo}/issues/${number}\n`;
}

function lastLabelEventOfRow(world: FakeRowsWorld, { number, label }: Parameters<CodeHostRows["lastLabelEventOf"]>[0]) {
  const events = world.gate.events.get(number) ?? [];
  if (Error.isError(events)) throw events;
  const last = events.findLast((event) => event.label === label);
  return last === undefined ? null : { event: last.event, at: Date.parse(last.at), by: String(last.actor) };
}

function pullStateWordOfPull(world: FakeRowsWorld, { repo: repository, number }: Parameters<CodeHostRows["pullStateWordOf"]>[0]) {
  const pull = isHome(world, repository) ? world.pulls.get(number) : undefined;
  if (pull === undefined) throw new Error(`the fake holds no pull request ${repository}#${number}`);
  return pull.merged || isClosedUnmerged(pull) ? "closed" : "open";
}

function issueStateAndLabelsOfRow(world: FakeRowsWorld, { repo: repository, number }: Parameters<CodeHostRows["issueStateAndLabelsOf"]>[0]) {
  const row = findRow(world, repository, number);
  if (row !== null) return { open: row.state === "OPEN", labels: [...row.labels] };
  const pull = isHome(world, repository) ? world.pulls.get(number) : undefined;
  return pull === undefined ? null : { open: !pull.merged && !isClosedUnmerged(pull), labels: [...pull.labels] };
}

function refuseRestJson(): never {
  throw new Error("the fake code host has no gh: a test of code that reads GitHub's REST api through the code host runs against the GitHub plugin");
}

function refuseOwnRunner(): never {
  throw new Error("the fake code host has no gh: a test of code that reaches GitHub through the code host's own runner runs against the GitHub plugin");
}

/**
 * The row `repo#number`, in this repository's world or among the foreign rows; `null` when the world holds none.
 * @param world the world a test seeds
 * @param repository the repository of the row, or absent for this one
 * @param number the row's number
 */
function findRow(world: FakeRowsWorld, repository: string | undefined, number: number): FakeRow | null {
  return (isHome(world, repository) ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`)) ?? null;
}

/**
 * A row the world does not hold is a refused read; `findRow` answers `null` for the operations that say a missing one is a 404.
 * @param world the world a test seeds
 * @param repository the repository of the row, or absent for this one
 * @param number the row's number
 */
function rowIn(world: FakeRowsWorld, repository: string | undefined, number: number): FakeRow {
  const row = findRow(world, repository, number);
  if (row === null) throw new Error(`the fake holds no row ${repository ?? world.repo}#${number}`);
  return row;
}
