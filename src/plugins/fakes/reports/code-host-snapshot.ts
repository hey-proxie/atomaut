// @ts-check
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { FakeSnapshot, SnapshotOperations } from "./code-host-snapshot.types.ts";

export const emptySnapshot = (): FakeSnapshot => ({ project: { id: "PVT_fake", statusOptions: ["Backlog", "Ready", "In progress", "Parked", "Done"] }, drafts: [], notEnumerated: [] });

const PAGE = 100;

const boardItemsPage = (world: FakeRowsWorld, cursor: string | null): string => {
  const lagging = world.reports.snapshot.notEnumerated;
  const rowItems = world.rows.values().filter((row) => row.onBoard && !lagging.includes(row.number)).toArray().toSorted((a, b) => a.number - b.number)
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
export function snapshotOperations(world: FakeRowsWorld): SnapshotOperations {
  return {
    boardItemsPageOf: ({ cursor }) => boardItemsPage(world, cursor),
    touchedItemTextOf: ({ project: number, issue }) => touchedItemText(world, number, issue),
  };
}
