// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { MilestoneRead, RoadmapFieldRead, RoadmapItemRead } from "../contracts/code-host-rows-facts.types.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";

/** What filing reads of the world beyond its rows and pull requests. */
export type FakeFiling = {
  /** The milestones of each repository, by `owner/name`; an `Error` is a refused read, and a repository the world holds none of has none. */
  milestones: Map<string, MilestoneRead[] | Error>;
  /** The milestone title of a row, by `owner/name#number`; a row with none is absent. */
  rowMilestones: Map<string, string>;
  /** The project items of a row with their value of the Roadmap field, by `owner/name#number`; an `Error` is a refused read, and a row the world holds none of is on no board. */
  roadmapItems: Map<string, RoadmapItemRead[] | Error>;
  /** The Roadmap field of each board, by `owner/boardNumber`; `null` is a board without the field, an `Error` a refused read, and a board the world holds nothing of cannot be read. */
  roadmapFields: Map<string, RoadmapFieldRead | null | Error>;
  /** The labels created in a repository other than the tracker's, as `owner/name:label`, and the arguments of every row filed from arguments. */
  labelsCreatedIn: string[];
  filed: string[][];
  /** The options set on board items, in order, and the rows whose board items were read (`owner/name#number`), in order. */
  optionsSet: { itemId: string; projectId: string; fieldId: string; optionId: string }[];
  roadmapReads: string[];
  /** What the list of the newest open rows prints instead of the rows (text that is not JSON, JSON that is not a list), or the error that read throws: absent, the rows the world holds. */
  openRowsAnswer?: string | Error;
};

export const emptyFiling = (): FakeFiling => ({ milestones: new Map(), rowMilestones: new Map(), roadmapItems: new Map(), roadmapFields: new Map(), labelsCreatedIn: [], filed: [], optionsSet: [], roadmapReads: [] });

const keyOf = (repo: string, number: number): string => `${repo}#${number}`;

const rowsOf = (world: FakeRowsWorld, repo: string): FakeRow[] =>
  repo === world.repo ? [...world.rows.values()] : [...world.foreignRows].filter(([key]) => key.startsWith(`${repo}#`)).map(([, row]) => row);

const refused = (answer: unknown): void => {
  if (answer instanceof Error) throw answer;
};

/**
 * The operations of filing a row, over the world. A fake has no program to run, so the runner it makes refuses, since every operation of the fake acts on the world.
 * @param world the seeded world the operations act on
 */
export function filingOperations(world: FakeRowsWorld): Pick<CodeHostRows, "argumentsRunOf" | "blockerRowOf" | "newestOpenRowsText" | "setBoardItemOption" | "fileRowFromArguments" | "milestonesOf" | "milestoneTitlesOf"
  | "addLabelsToRowIn" | "bodyTextOfRowIn" | "milestoneTitleOfRow" | "roadmapItemsOf" | "roadmapFieldOf"> {
  const { filing } = world;
  return {
    ...rowOperations(world, filing),
    ...rowFieldOperations(world, filing),
    ...boardOperations(world, filing),
  };
}

function rowOperations(world: FakeRowsWorld, filing: FakeFiling): Pick<CodeHostRows, "argumentsRunOf" | "blockerRowOf" | "newestOpenRowsText" | "fileRowFromArguments"> {
  return {
    argumentsRunOf: () => () => { throw new Error("the fake code host has no program to run"); },
    blockerRowOf: ({ number, repo }) => blockerRowIn(world, repo, number),
    newestOpenRowsText: (request) => newestOpenRowsIn(world, filing, request),
    fileRowFromArguments: (request) => fileRowFrom(world, filing, request),
  };
}

function rowFieldOperations(world: FakeRowsWorld, filing: FakeFiling): Pick<CodeHostRows, "addLabelsToRowIn" | "bodyTextOfRowIn" | "milestoneTitleOfRow"> {
  return {
    addLabelsToRowIn: (request) => addLabelsTo(world, request),
    bodyTextOfRowIn: ({ repo, number }) => rowIn(world, repo, number).body,
    milestoneTitleOfRow: (request) => milestoneTitleIn(world, filing, request),
  };
}

function boardOperations(world: FakeRowsWorld, filing: FakeFiling): Pick<CodeHostRows, "setBoardItemOption" | "milestonesOf" | "milestoneTitlesOf" | "roadmapItemsOf" | "roadmapFieldOf"> {
  return {
    setBoardItemOption: (request) => setBoardItemOptionIn(world, filing, request),
    milestonesOf: ({ repo }) => milestonesIn(filing, repo).map((milestone) => ({ ...milestone })),
    milestoneTitlesOf: ({ repo }) => milestonesIn(filing, repo).map((milestone) => String(milestone.title ?? "").trim()).filter(Boolean),
    roadmapItemsOf: ({ repo, number }) => roadmapItemsIn(filing, repo, number),
    roadmapFieldOf: ({ owner, boardNumber }) => roadmapFieldIn(filing, owner, boardNumber),
  };
}

function milestonesIn(filing: FakeFiling, repo: string): MilestoneRead[] {
  const held = filing.milestones.get(repo) ?? [];
  refused(held);
  return held as MilestoneRead[];
}

function blockerRowIn(world: FakeRowsWorld, repo: string, number: number) {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(keyOf(repo, number));
  return row === undefined ? null : { state: row.state, body: row.body };
}

function newestOpenRowsIn(world: FakeRowsWorld, filing: FakeFiling, { repo, limit }: Parameters<CodeHostRows["newestOpenRowsText"]>[0]): string {
  world.calls.push(`newestOpenRowsText ${repo} ${limit}`);
  if (filing.openRowsAnswer instanceof Error) throw filing.openRowsAnswer;
  return filing.openRowsAnswer ?? openRowsText(world, repo, limit);
}

function openRowsText(world: FakeRowsWorld, repo: string, limit: number): string {
  return JSON.stringify(rowsOf(world, repo).filter((row) => row.state === "OPEN").sort((a, b) => b.number - a.number).slice(0, limit).map(({ number, title }) => ({ number, title })));
}

function fileRowFrom(world: FakeRowsWorld, filing: FakeFiling, { argv }: Parameters<CodeHostRows["fileRowFromArguments"]>[0]): string {
  const repo = flagValues(argv, "repo")[0] ?? world.repo;
  filing.filed.push([...argv]);
  const number = world.takeNumber();
  const row: FakeRow = { number, title: flagValues(argv, "title")[0] ?? "", body: flagValues(argv, "body")[0] ?? "", state: "OPEN", labels: flagValues(argv, "label"), createdAt: new Date(world.now()).toISOString(), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null };
  if (repo === world.repo) world.rows.set(number, row);
  else world.foreignRows.set(keyOf(repo, number), row);
  return `https://github.com/${repo}/issues/${number}`;
}

function addLabelsTo(world: FakeRowsWorld, { repo, number, labels }: Parameters<CodeHostRows["addLabelsToRowIn"]>[0]): void {
  const row = rowIn(world, repo, number);
  for (const label of labels) if (!row.labels.includes(label)) row.labels.push(label);
}

function milestoneTitleIn(world: FakeRowsWorld, filing: FakeFiling, { repo, number }: Parameters<CodeHostRows["milestoneTitleOfRow"]>[0]): string {
  rowIn(world, repo, number);
  return filing.rowMilestones.get(keyOf(repo, number)) ?? "";
}

function setBoardItemOptionIn(world: FakeRowsWorld, filing: FakeFiling, { itemId, projectId, fieldId, optionId }: Parameters<CodeHostRows["setBoardItemOption"]>[0]): void {
  filing.optionsSet.push({ itemId, projectId, fieldId, optionId });
  const option = [...filing.roadmapFields.values()].flatMap((field) => (field instanceof Error || field === null || field.fieldId !== fieldId ? [] : field.options)).find(({ id }) => id === optionId);
  if (option === undefined) throw new Error(`the fake holds no option ${optionId} of field ${fieldId}`);
  const item = [...filing.roadmapItems.values()].flatMap((items) => (items instanceof Error ? [] : items)).find(({ id }) => id === itemId);
  if (item === undefined) throw new Error(`the fake holds no board item ${itemId}`);
  item.value = option.name;
  world.calls.push(`setBoardItemOption ${itemId}`);
}

function roadmapItemsIn(filing: FakeFiling, repo: string, number: number): RoadmapItemRead[] {
  filing.roadmapReads.push(keyOf(repo, number));
  const held = filing.roadmapItems.get(keyOf(repo, number)) ?? [];
  refused(held);
  return (held as RoadmapItemRead[]).map((item) => ({ ...item }));
}

function roadmapFieldIn(filing: FakeFiling, owner: string, boardNumber: number): RoadmapFieldRead | null {
  const held = filing.roadmapFields.get(`${owner}/${boardNumber}`);
  if (held === undefined) throw new Error(`could not read ${owner}/projects/${boardNumber}`);
  refused(held);
  return held as RoadmapFieldRead | null;
}

/**
 * The value of `--name` in the arguments of a create, in either spelling; the last one given wins.
 * @param argv the arguments of a create
 * @param name the flag's name, without its dashes
 */
function flagValues(argv: string[], name: string): string[] {
  return argv.flatMap((arg, index) => (arg === `--${name}` ? [argv[index + 1] ?? ""] : arg.startsWith(`--${name}=`) ? [arg.slice(name.length + 3)] : []));
}

function rowIn(world: FakeRowsWorld, repo: string, number: number): FakeRow {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(keyOf(repo, number));
  if (row === undefined) throw new Error(`the fake holds no row ${keyOf(repo, number)}`);
  return row;
}
