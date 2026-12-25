import type { DueEntry } from "../readings/due-index.types.ts";
import { writeDueIndex } from "../readings/due-index.ts";
import { BACKLOG_LABEL } from "../project/project-vocabulary.ts";
import { fleetHoldUntil, notBeforeDate } from "../holds/waiting-condition.ts";
import { AGED_BACKLOG_MS } from "./causes/rows-backlog.ts";
import { labelsOf } from "./vocabulary.ts";
import type { DueInstantsOptions } from "./due-index-write.types.ts";

/**
 * Writes `repo`'s due instants from its open rows, replacing what an earlier pass wrote for it. Other repositories' entries are kept.
 * `readOpenRows` calls this only in webhook mode; poll writes no index.
 * @param options the index file, the repository and its open rows
 * @param options.path the due-index file to update
 * @param options.repo the repository whose entries are replaced
 * @param options.rows the open rows read from that repository
 */
export function recordDueInstants({ path, repo, rows }: DueInstantsOptions): void {
  writeDueIndex({ path, repo, entries: dueEntriesOf(rows) });
}

/**
 * Each dated wait a row carries, as the instant it comes due. `Not-before:` and `Fleet-hold-until:` come due at the date they name; a backlog row comes
 * due once it is OLDER than `AGED_BACKLOG_MS`, which `rows-backlog.ts` compares strictly, so the instant is one millisecond past that. A row with no
 * parsable date contributes nothing: there is no instant to wait for.
 * @param rows the open rows to scan for dated waits
 */
export function dueEntriesOf(rows: any[]): DueEntry[] {
  return rows.flatMap((row): DueEntry[] => dueEntriesOfRow(row));
}

type OpenRow = Parameters<typeof dueEntriesOf>[0][number];

function dueEntriesOfRow(row: OpenRow): DueEntry[] {
  const number = Number(row?.number);
  if (!Number.isSafeInteger(number)) return [];
  const entries: DueEntry[] = [];
  const notBefore = Date.parse(notBeforeDate(row.body) ?? "");
  if (Number.isFinite(notBefore)) entries.push({ number, dueAtMs: notBefore, kind: "not-before" });
  const fleetHold = Date.parse(fleetHoldUntil(row.body) ?? "");
  if (Number.isFinite(fleetHold)) entries.push({ number, dueAtMs: fleetHold, kind: "fleet-hold-until" });
  entries.push(...agedBacklogEntryOf(row, number));
  return entries;
}

function agedBacklogEntryOf(row: OpenRow, number: number): DueEntry[] {
  const createdAt = Date.parse(row.createdAt);
  const isAgedBacklog = labelsOf(row).includes(BACKLOG_LABEL) && Number.isFinite(createdAt);
  return isAgedBacklog ? [{ number, dueAtMs: createdAt + AGED_BACKLOG_MS + 1, kind: "aged-backlog" }] : [];
}
