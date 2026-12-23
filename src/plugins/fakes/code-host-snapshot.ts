// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRowsWorld } from "./code-host-rows.ts";

/** What the board's snapshot reads of the world beyond its rows. */
export type FakeSnapshot = {
  /** The project: its id, and the option names of its Status field (`null`: the page does not carry the field). */
  project: { id: string; statusOptions: string[] | null };
  /** The ids of the draft items on the board: items with no issue behind them, which the items connection carries with `content: null`. */
  drafts: string[];
  /** The numbers of rows that are on the board (`onBoard`) though the project's items connection has not enumerated them yet; one issue's own item read finds them. */
  notEnumerated: number[];
};

export const emptySnapshot = (): FakeSnapshot => ({ project: { id: "PVT_fake", statusOptions: ["Backlog", "Ready", "In progress", "Parked", "Done"] }, drafts: [], notEnumerated: [] });

const PAGE = 100;

type Operations = Pick<CodeHostRows, "boardItemsPageOf" | "touchedItemTextOf">;

const boardItemsPage = (world: FakeRowsWorld, cursor: string | null): string => {
  const lagging = world.reports.snapshot.notEnumerated;
  const rowItems = [...world.rows.values()].filter((row) => row.onBoard && !lagging.includes(row.number)).sort((a, b) => a.number - b.number)
    .map((row) => ({ id: `PVTI_${row.number}`, content: { number: row.number, title: row.title, state: row.state },
      fieldValues: { nodes: row.boardStatus === null ? [] : [{ name: row.boardStatus, field: { name: "Status" } }] } }));
  const items = [...rowItems, ...world.reports.snapshot.drafts.map((id) => ({ id, content: null, fieldValues: { nodes: [] } }))];
  const from = cursor === null ? 0 : Number(cursor);
  const next = from + PAGE;
  const statusOptions = world.reports.snapshot.project.statusOptions;
  const field = statusOptions === null ? undefined : { options: statusOptions.map((name) => ({ name })) };
  return JSON.stringify({ data: { organization: { projectV2: { ...(field === undefined ? {} : { field }), items: { pageInfo: { hasNextPage: next < items.length, endCursor: next < items.length ? String(next) : null }, nodes: items.slice(from, next) } } } } });
};

const touchedItemText = (world: FakeRowsWorld, number: number, issue: number): string => {
  const row = world.rows.get(issue);
  const node = row === undefined ? null : { number: row.number, title: row.title, state: row.state,
    projectItems: { totalCount: row.onBoard ? 1 : 0, nodes: row.onBoard ? [{ id: `PVTI_${row.number}`, project: { number }, fieldValueByName: row.boardStatus === null ? null : { name: row.boardStatus } }] : [] } };
  return JSON.stringify({ data: { organization: { projectV2: { id: world.reports.snapshot.project.id } }, repository: { issue: node } } });
};

/**
 * The board's item reads over the world a test seeds. The two reads answer GitHub's own text, rendered from the rows, so a core test seeds rows and not a stubbed GraphQL response.
 * @param world the test's world: its rows, and the snapshot's reports
 */
export function snapshotOperations(world: FakeRowsWorld): Operations {
  return {
    boardItemsPageOf: ({ cursor }) => boardItemsPage(world, cursor),
    touchedItemTextOf: ({ project: number, issue }) => touchedItemText(world, number, issue),
  };
}
