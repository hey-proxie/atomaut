// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { MilestoneRead, RoadmapFieldRead, RoadmapItemRead } from "../../contracts/code-host-rows-facts.types.ts";
import type { FakeRow, FakeRowsWorld } from "../code-host-rows.ts";
import type { FakeFiling } from "./code-host-filing.types.ts";

export const emptyFiling = (): FakeFiling => ({ milestones: new Map(), rowMilestones: new Map(), roadmapItems: new Map(), roadmapFields: new Map(), labelsCreatedIn: [], filed: [], optionsSet: [], roadmapReads: [] });

const keyOf = (repository: string, number: number): string => `${repository}#${number}`;

const rowsOf = (world: FakeRowsWorld, repository: string): FakeRow[] =>
  repository === world.repo ? world.rows.values().toArray() : world.foreignRows.entries().filter(([key]) => key.startsWith(`${repository}#`)).map(([, row]) => row).toArray();

const refused = (answer: unknown): void => {
  if (Error.isError(answer)) throw answer;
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

const refusesToRun = (): never => { throw new Error("the fake code host has no program to run"); };

function rowOperations(world: FakeRowsWorld, filing: FakeFiling): Pick<CodeHostRows, "argumentsRunOf" | "blockerRowOf" | "newestOpenRowsText" | "fileRowFromArguments"> {
  return {
    argumentsRunOf: () => refusesToRun,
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

function milestonesIn(filing: FakeFiling, repository: string): MilestoneRead[] {
  const held = filing.milestones.get(repository) ?? [];
  refused(held);
  return held as MilestoneRead[];
}

function blockerRowIn(world: FakeRowsWorld, repository: string, number: number) {
  const row = repository === world.repo ? world.rows.get(number) : world.foreignRows.get(keyOf(repository, number));
  return row === undefined ? null : { state: row.state, body: row.body };
}

function newestOpenRowsIn(world: FakeRowsWorld, filing: FakeFiling, { repo, limit }: Parameters<CodeHostRows["newestOpenRowsText"]>[0]): string {
  world.calls.push(`newestOpenRowsText ${repo} ${limit}`);
  if (Error.isError(filing.openRowsAnswer)) throw filing.openRowsAnswer;
  return filing.openRowsAnswer ?? openRowsText(world, repo, limit);
}

function openRowsText(world: FakeRowsWorld, repository: string, limit: number): string {
  return JSON.stringify(rowsOf(world, repository).filter((row) => row.state === "OPEN").toSorted((a, b) => b.number - a.number).slice(0, limit).map(({ number, title }) => ({ number, title })));
}

function fileRowFrom(world: FakeRowsWorld, filing: FakeFiling, { argv }: Parameters<CodeHostRows["fileRowFromArguments"]>[0]): string {
  const repository = flagValues(argv, "repo").at(0) ?? world.repo;
  filing.filed.push([...argv]);
  const number = world.takeNumber();
  const row: FakeRow = { number, title: flagValues(argv, "title").at(0) ?? "", body: flagValues(argv, "body").at(0) ?? "", state: "OPEN", labels: flagValues(argv, "label"), createdAt: new Date(world.now()).toISOString(), closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null };
  if (repository === world.repo) world.rows.set(number, row);
  else world.foreignRows.set(keyOf(repository, number), row);
  return `https://github.com/${repository}/issues/${number}`;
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
  const option = filing.roadmapFields.values().flatMap((field) => (field === null || Error.isError(field) || field.fieldId !== fieldId ? [] : field.options)).find(({ id }) => id === optionId);
  if (option === undefined) throw new Error(`the fake holds no option ${optionId} of field ${fieldId}`);
  const item = filing.roadmapItems.values().flatMap((items) => (Error.isError(items) ? [] : items)).find(({ id }) => id === itemId);
  if (item === undefined) throw new Error(`the fake holds no board item ${itemId}`);
  item.value = option.name;
  world.calls.push(`setBoardItemOption ${itemId}`);
}

function roadmapItemsIn(filing: FakeFiling, repository: string, number: number): RoadmapItemRead[] {
  filing.roadmapReads.push(keyOf(repository, number));
  const held = filing.roadmapItems.get(keyOf(repository, number)) ?? [];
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
  return argv.flatMap((argument, index) => (argument === `--${name}` ? [argv.at(index + 1) ?? ""] : (argument.startsWith(`--${name}=`) ? [argument.slice(name.length + 3)] : [])));
}

function rowIn(world: FakeRowsWorld, repository: string, number: number): FakeRow {
  const row = repository === world.repo ? world.rows.get(number) : world.foreignRows.get(keyOf(repository, number));
  if (row === undefined) throw new Error(`the fake holds no row ${keyOf(repository, number)}`);
  return row;
}
