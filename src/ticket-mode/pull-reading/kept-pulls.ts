// @ts-check
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { SETTLED, type Entry, type PullRequest, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";

/**
 * The pull requests of `entry`'s ticket that `watchFeedback` does not read: all of the kept ones for an entry that is not finished, and the ones outside its own open pull requests for a finished one, whose outcome or round names only the
 * pull requests it ended on. PURE.
 * @param queue the queue the entry is on
 * @param entry the ticket's run
 * @param settled the addresses of the pull requests a code host read as merged or closed
 */
export function unwatchedPullsOf(queue: Queue, entry: Entry, settled: ReadonlySet<string>): readonly PullRequest[] {
  const watched = new Set(entry.phase === "finished" ? openPulls(entry).map(({ url }) => url) : []);
  return keptPullsOf(queue, entry.ticket.key, settled).filter(({ url }) => !watched.has(url));
}

/**
 * The pull requests ticket `key` has from the board that are still open as far as the board knows: those its run log opened and the entry holds (`pullsOf`), each once, less the ones the log saw merge, the ones the entry's last read of the tracker
 * says merged or closed, and the ones a read of the code host found merged or closed (`settled`, which the pool keeps in memory, so a closed pull request is read once for a process). A log address that is no pull request on the code host has no
 * repository to name, and is left out. An entry holds its pull requests only in the outcome or round that names them, and a re-queue, a plan step or a Remove drops them, so the run log is the record: it survives every one of them. PURE.
 * @param queue the queue the ticket's entry is on
 * @param key the ticket's key
 * @param settled the addresses of the pull requests a code host read as merged or closed
 */
export function keptPullsOf(queue: Queue, key: string, settled: ReadonlySet<string>): readonly PullRequest[] {
  const entry = queue.entries.find((candidate) => candidate.ticket.key === key);
  const events = logOf(queue, key);
  const merged = new Set(events.flatMap((event) => (event.kind === "merged" ? [event.url] : [])));
  const opened = pullsWithRepository(events.flatMap((event) => (event.kind === "pr-opened" ? [event.url] : [])));
  const held = entry === undefined ? [] : pullsOf<PullRequest>(entry);
  const isOpen = (url: string): boolean => !merged.has(url) && !settled.has(url) && entry?.pullStates?.[url] !== "merged" && entry?.pullStates?.[url] !== "closed";
  const seen = new Set<string>();
  return [...held, ...opened].filter(({ url }) => isOpen(url) && !seen.has(url) && seen.add(url));
}

function pullsWithRepository(urls: readonly string[]): PullRequest[] {
  return urls.flatMap((url): PullRequest[] => {
    const repository = parsePull(url)?.repo;
    return repository === undefined ? [] : [{ repo: repository, url }];
  });
}

/**
 * The address of every pull request a ticket on `queue` holds, settled tickets included: the kept ones, less those `settled` says merged or closed, and the ones its outcome, round or run names. The pass over the pull requests no ticket holds leaves these alone. PURE.
 * @param queue the queue whose tickets' pull requests are listed
 * @param settled the addresses of the pull requests a code host read as merged or closed
 */
export function heldPullUrlsOf(queue: Queue, settled: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(queue.entries.flatMap((entry) => [...keptPullsOf(queue, entry.ticket.key, settled), ...pullsOf<PullRequest>(entry)]).map(({ url }) => url));
}

/**
 * Every kept pull request of every ticket on the queue that the tracker has not settled, each once: what the board's `pulls` map lists whatever phase the run is in. PURE.
 * @param queue the queue whose tickets' pull requests are listed
 * @param settled the addresses of the pull requests a code host read as merged or closed
 */
export function boardPullsOf(queue: Queue, settled: ReadonlySet<string>): readonly PullRequest[] {
  const seen = new Set<string>();
  return queue.entries.filter((entry) => !SETTLED.has(entry.trackerState ?? "")).flatMap((entry) => keptPullsOf(queue, entry.ticket.key, settled)).filter(({ url }) => !seen.has(url) && seen.add(url));
}
