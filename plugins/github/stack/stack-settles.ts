/**
 * The pull requests of a repository that are in a stack and were settled, as the board reads them to tell a stacked merge a bot made from one a person made (contract 4.11, HEY-23).
 *
 * THE SOURCE IS A PULL REQUEST'S ISSUE TIMELINE (`repos/<repo>/issues/<n>/timeline`), because only it says both that the pull request was in a stack (an `added_to_stack` event) and who queued it (each event's `actor.login` and
 * `actor.type`, `Bot` or `User`). Measured on 2026-12-15 on #1872 of a11ign/atomaut: `added_to_stack` by a bot, then `added_to_merge_queue` by a person, then `merged` by the same person. The list of pull requests does not carry `stack`
 * (measured absent on `pulls?state=closed`), and the single read of one costs a call each, as the timeline does.
 *
 * A SETTLE IS THE EARLIEST OF THE PULL REQUEST'S `added_to_merge_queue`, `auto_merge_enabled` AND `merged` EVENTS, so a person who queued a pull request that GitHub's queue later merged (the `merged` event carries the queuer) is the settler,
 * never read as a bot's merge.
 *
 * READ ONLY, AND CHEAP TO REPEAT. Every call this makes is a `gh api` read with no field, which GitHub answers as a GET. The list of pull requests is paged newest-updated first only until a page reaches `since`, and a timeline is read only for a
 * pull request updated since then that is open or merged, once for each `updated_at` it has (a pull request nobody touched is not read again). Null is "could not ask", never "none": a refused page, an answer that does not parse and a list cut
 * short at {@link MAX_LIST_PAGES} pages are all null.
 */
import type { StackSettle } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../index.types.ts";

/** An `owner/name` as GitHub spells it. */
const FULL_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** The most pages of pull requests, and of one timeline, read for one answer: a list or a timeline longer than this is cut short, which is null. */
export const MAX_LIST_PAGES = 10;
/** What GitHub answers in one page. */
const PAGE_SIZE = 100;
/** How many timelines are read at once. */
const TIMELINES_AT_ONCE = 8;

/** The events of a timeline that settle a pull request, and how each is said. */
const SETTLING: ReadonlyMap<string, StackSettle["how"]> = new Map([["added_to_merge_queue", "queued"], ["auto_merge_enabled", "auto-merge"], ["merged", "merged"]]);

/** A row of GitHub's answer. */
type Row = Readonly<Record<string, unknown>>;

/** A settle without the pull request it is of. */
type Settle = Omit<StackSettle, "number" | "url">;

/** What a timeline said of a pull request: whether it is in a stack, and its first settle (null when nothing settled it yet). */
type Timeline = Readonly<{ stacked: boolean; settle: Settle | null }>;

/** One pull request of the list, as much of it as is read here. */
type ListedPull = Readonly<{ number: number; url: string; updatedAt: number; open: boolean; merged: boolean }>;

/** The timelines read, by `owner/name#number`, with the `updated_at` of the pull request each was read at. */
type Memory = Map<string, Readonly<{ updatedAt: number; timeline: Timeline }>>;

/** One read: the plugin's `gh`, the timelines already read, the repository and the time to read from. */
type Ask = Readonly<{ gh: AsyncGh; memory: Memory; repository: string; since: number }>;

/** The read of the stacked settles of a repository from a time. */
export type StackSettleReader = (repository: string, since: number) => Promise<readonly StackSettle[] | null>;

/**
 * The `gh` arguments that read page `page` of the pull requests of `repository`, the most recently updated first.
 *
 * @param repository the repository, `owner/name`
 * @param page the page, from 1
 */
export const pullsArgs = (repository: string, page: number): string[] =>
  ["api", `repos/${repository}/pulls?state=all&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=${page}`];

/**
 * The `gh` arguments that read page `page` of the timeline of pull request `number` of `repository`.
 *
 * @param repository the repository, `owner/name`
 * @param number the pull request's number
 * @param page the page, from 1
 */
export const timelineArgs = (repository: string, number: number, page: number): string[] =>
  ["api", `repos/${repository}/issues/${number}/timeline?per_page=${PAGE_SIZE}&page=${page}`];

/**
 * The reader of the stacked settles of a repository, with the memory of the timelines it has read: one timeline for each pull request and `updated_at`.
 *
 * @param gh the plugin's `gh`
 */
export function createStackSettleReader(gh: AsyncGh): StackSettleReader {
  const memory: Memory = new Map();
  return (repository, since) => settlesFrom({ gh, memory, repository, since });
}

/**
 * The stacked settles `ask` wants, or null for "could not ask": a repository that is no `owner/name`, a time that is no time, a refused read and an answer that cannot be read.
 *
 * @param ask the read
 */
async function settlesFrom(ask: Ask): Promise<readonly StackSettle[] | null> {
  const valid = FULL_NAME.test(ask.repository) && Number.isFinite(ask.since);
  try {
    return valid ? await readSettles(ask) : null;
  } catch {
    return null;
  }
}

/**
 * The stacked settles at or after `ask.since`, earliest first, THROWING where a read is refused or unreadable.
 *
 * @param ask the read
 */
async function readSettles(ask: Ask): Promise<StackSettle[] | null> {
  const pulls = await listedFrom(ask, 1);
  if (pulls === null) return null;
  const timelines = await timelinesOf(ask, pulls);
  return pulls.flatMap((pull, index) => settleOfPull(pull, timelines[index], ask.since)).sort((a, b) => a.at - b.at);
}

/**
 * The settle of a pull request, as a one-item list, or none when it is not in a stack, nothing settled it, or it was settled before `since`.
 *
 * @param pull the pull request
 * @param timeline what its timeline said
 * @param since the time to read from, in epoch milliseconds
 */
function settleOfPull(pull: ListedPull, timeline: Timeline, since: number): StackSettle[] {
  const { settle } = timeline;
  return timeline.stacked && settle !== null && settle.at >= since ? [{ number: pull.number, url: pull.url, ...settle }] : [];
}

/**
 * The timelines of `pulls`, in their order, read {@link TIMELINES_AT_ONCE} at a time.
 *
 * @param ask the read
 * @param pulls the pull requests
 */
async function timelinesOf(ask: Ask, pulls: readonly ListedPull[]): Promise<Timeline[]> {
  const read: Timeline[] = [];
  for (let from = 0; from < pulls.length; from += TIMELINES_AT_ONCE) read.push(...(await Promise.all(pulls.slice(from, from + TIMELINES_AT_ONCE).map((pull) => timelineOf(ask, pull)))));
  return read;
}

/**
 * The pull requests updated at or after `ask.since` that are open or merged, newest update first, read from page `page` on, or null when the list was cut short: a page is read only while the one before it reached back to `since`, and at most
 * {@link MAX_LIST_PAGES} of them.
 *
 * @param ask the read
 * @param page the page to read, from 1
 */
async function listedFrom(ask: Ask, page: number): Promise<ListedPull[] | null> {
  if (page > MAX_LIST_PAGES) return null;
  const pulls = rowsOf(await ask.gh(pullsArgs(ask.repository, page))).map(pullOf);
  const wanted = pulls.filter((pull) => pull.updatedAt >= ask.since && (pull.open || pull.merged));
  if (pulls.length < PAGE_SIZE || pulls.some((pull) => pull.updatedAt < ask.since)) return wanted;
  const rest = await listedFrom(ask, page + 1);
  return rest === null ? null : [...wanted, ...rest];
}

/**
 * The rows of a page `gh` printed, THROWING for an answer that is no list.
 *
 * @param text what `gh` printed
 */
function rowsOf(text: string): Row[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error("GitHub answered no list");
  return parsed.filter((row): row is Row => typeof row === "object" && row !== null);
}

/**
 * A pull request of the list as it is read here, THROWING for one that lacks a field read.
 *
 * @param row the row of GitHub's list
 */
function pullOf(row: Row): ListedPull {
  const updatedAt = typeof row.updated_at === "string" ? Date.parse(row.updated_at) : Number.NaN;
  if (typeof row.number !== "number" || typeof row.html_url !== "string") throw new Error("a pull request of GitHub's list lacks a field the board reads");
  if (Number.isNaN(updatedAt)) throw new Error("a pull request of GitHub's list has no time of its update");
  return { number: row.number, url: row.html_url, updatedAt, open: row.state === "open", merged: typeof row.merged_at === "string" };
}

/**
 * What the timeline of `pull` says, read once for each `updated_at` of the pull request.
 *
 * @param ask the read
 * @param pull the pull request
 */
async function timelineOf(ask: Ask, pull: ListedPull): Promise<Timeline> {
  const key = `${ask.repository}#${pull.number}`;
  const held = ask.memory.get(key);
  if (held?.updatedAt === pull.updatedAt) return held.timeline;
  const timeline = timelineIn(await eventsFrom(ask, pull.number, 1));
  ask.memory.set(key, { updatedAt: pull.updatedAt, timeline });
  return timeline;
}

/**
 * Every event of a pull request's timeline from page `page` on, THROWING when it is longer than {@link MAX_LIST_PAGES} pages.
 *
 * @param ask the read
 * @param number the pull request's number
 * @param page the page to read, from 1
 */
async function eventsFrom(ask: Ask, number: number, page: number): Promise<Row[]> {
  if (page > MAX_LIST_PAGES) throw new Error(`the timeline of ${ask.repository}#${number} is longer than ${MAX_LIST_PAGES} pages`);
  const rows = rowsOf(await ask.gh(timelineArgs(ask.repository, number, page)));
  return rows.length < PAGE_SIZE ? rows : [...rows, ...(await eventsFrom(ask, number, page + 1))];
}

/**
 * Whether a timeline holds an `added_to_stack` event, and the earliest of the events that settle the pull request.
 *
 * @param events the events of the timeline
 */
function timelineIn(events: readonly Row[]): Timeline {
  const [first] = events.flatMap(settleOf).sort((a, b) => a.at - b.at);
  return { stacked: events.some((event) => event.event === "added_to_stack"), settle: first ?? null };
}

/**
 * The settle an event is, as a one-item list, or none for an event that settles nothing or lacks the actor or time read.
 *
 * @param event the event of the timeline
 */
function settleOf(event: Row): Settle[] {
  const how = typeof event.event === "string" ? SETTLING.get(event.event) : undefined;
  const at = typeof event.created_at === "string" ? Date.parse(event.created_at) : Number.NaN;
  const who = actorOf(event.actor);
  return how === undefined || who === null || Number.isNaN(at) ? [] : [{ how, ...who, at }];
}

/**
 * Who did an event, and whether that account is a bot (GitHub's `actor.type` is `Bot`), or null when it names nobody.
 *
 * @param actor the event's `actor`
 */
function actorOf(actor: unknown): Pick<Settle, "actor" | "bot"> | null {
  const { login, type } = (typeof actor === "object" && actor !== null ? actor : {}) as Row;
  return typeof login === "string" && login !== "" ? { actor: login, bot: type === "Bot" } : null;
}
