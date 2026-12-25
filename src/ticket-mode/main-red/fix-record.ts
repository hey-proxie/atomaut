// @ts-check
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/**
 * The key the first fix ticket for `check` in `repository` (`owner/name`) is recorded under. PURE.
 * There is one fix ticket for each repository and check: the request is recorded in the dependency sweep's file (`dependency-tickets.json`, `dependency-updates/filed.ts`) under this key, so the sweep asks the writer for it, settles it, queues the one ticket it made and asks again after a run that made none.
 * @param repository the repository, as `owner/name`
 * @param check the check's name
 */
export const fixKey = (repository: string, check: string): string => `main-red:${repository}:${check}`;

/**
 * The key of the fix after `ticket`, the fix recorded under `key`, merged. PURE.
 * A key is never asked for again, so a check that goes red on main again after its fix merged is recorded under the next key of the chain.
 * @param key the key of the fix that merged
 * @param ticket the fix's ticket
 */
const nextKey = (key: string, ticket: string): string => `${key} after ${ticket}`;

/** Where the check's fix stands: the key its current record is under, and that record, or undefined when nothing was asked for under it yet; and the last fix of the chain that merged, or null when none has. */
export type CurrentFix = Readonly<{ key: string; entry: DependencyEntry | undefined; lastMerged: string | null }>;

/**
 * The current record of the fix for `check` in `repository`: the first key of its chain whose record is not a filed ticket that merged. `merged` says whether a ticket's pull request merged. The chain is never longer than the
 * records there are, so a record that names itself ends it. PURE.
 * @param tickets the dependency sweep's records, by key
 * @param repository the repository, as `owner/name`
 * @param options the check's name, and whether a ticket's pull request merged
 * @param options.check the check's name
 * @param options.merged whether a ticket's pull request merged
 */
export function currentFix(tickets: Readonly<Record<string, DependencyEntry>>, repository: string, options: { check: string; merged: (ticket: string) => boolean }): CurrentFix {
  let fix: { key: string; lastMerged: string | null } = { key: fixKey(repository, options.check), lastMerged: null };
  let next = nextMergedLink(tickets, fix, options.merged);
  for (let link = 0; next !== null && link <= Object.keys(tickets).length; link++) {
    fix = next;
    next = nextMergedLink(tickets, fix, options.merged);
  }
  return { key: fix.key, entry: tickets[fix.key], lastMerged: fix.lastMerged };
}

function nextMergedLink(tickets: Readonly<Record<string, DependencyEntry>>, fix: { key: string; lastMerged: string | null }, merged: (ticket: string) => boolean): { key: string; lastMerged: string } | null {
  const entry = tickets[fix.key];
  if (entry?.state !== "filed" || !merged(entry.ticket)) return null;
  return { key: nextKey(fix.key, entry.ticket), lastMerged: entry.ticket };
}

/**
 * Whether the board's run of `ticket` has its pull requests merged: it has some, none of them is still open, and one merged, as last read. A ticket the queue does not hold is not known to have merged, so a fix a person
 * took off the board leaves the pull requests it holds held, naming it. PURE.
 * @param queue the queue whose entries are read
 * @param ticket the ticket to ask about
 */
export function fixMergedOn(queue: Queue, ticket: string): boolean {
  return queue.entries.some((entry) => entry.ticket.key === ticket && openPulls(entry).length === 0 && pullsOf(entry).some(({ url }) => entry.pullStates?.[url] === "merged"));
}
