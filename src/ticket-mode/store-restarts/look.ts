// @ts-check
/** What one look at the store's containers adds to what the board remembers of them (HEY-511). PURE. */
import type { Kept, KernelRead, Kill, Found, KnownLook, Look, Rise, Seen, StoreContainer, StoreRecord } from "./store-restarts.types.ts";

/** How long a rise is listed. */
export const LISTED_MS = 24 * 60 * 60 * 1000;
/** How far before the last look a kill is still taken: Docker counts a restart a moment after the kernel writes its line. A kill already counted is never counted again. */
export const LATE_MS = 60_000;

/** The record after `look`: every container's count, and a rise for each that restarted or was killed. A board with no record only takes the counts down. PURE. */
export function recordAfter(look: Look): StoreRecord {
  const { record, containers, at } = look;
  if (record === null) return { lookedAt: at, containers: Object.fromEntries(containers.map((each) => [each.id, firstKept(each, at)])), rises: [] };
  const found = containers.map((container) => seenOf(container, { ...look, record }));
  return {
    lookedAt: at,
    containers: Object.fromEntries(found.map(({ id, kept }) => [id, kept])),
    rises: [...listedRises(record.rises, at), ...found.flatMap(({ rise }) => rise)],
  };
}

/** The rises of `rises` still listed at `at`. PURE. */
export const listedRises = (rises: readonly Rise[], at: number): Rise[] => rises.filter((rise) => at - rise.at < LISTED_MS);

/** Whether a look at `containers` against `record` needs the kernel's lines: a count rose, or Docker says one was killed for memory. PURE. */
export const isKernelReadNeeded = (record: StoreRecord | null, containers: readonly StoreContainer[]): boolean =>
  record !== null && containers.some((container) => container.oomKilled || restartsSince(record, container) > 0);

/** The time from which the kernel's lines are asked: a little before the last look of `record`. PURE. */
export const linesFrom = (record: StoreRecord): number => record.lookedAt - LATE_MS;

const firstKept = ({ restarts, oomKilled }: StoreContainer, at: number): Kept => ({ restarts, killedUpTo: at, oomSeen: oomKilled });

/**
 * How often a container restarted since `record`: one it does not know began at 0, and a count that went down began again. PURE.
 * @param record what the board remembers
 * @param container the container now
 * @param container.id its id
 * @param container.restarts its restart count
 */
function restartsSince(record: StoreRecord, { id, restarts }: StoreContainer): number {
  const last = record.containers[id]?.restarts ?? 0;
  return restarts >= last ? restarts - last : restarts;
}

/** What is kept of `container` after `look`, with its rise, if it has one. PURE. */
function seenOf(container: StoreContainer, look: KnownLook): Seen {
  const { id, restarts, oomKilled } = container;
  const known = look.record.containers[id];
  const counted = Math.max(known?.killedUpTo ?? 0, linesFrom(look.record));
  const rose = restartsSince(look.record, container);
  const kills = oomKilled || rose > 0 ? killsOf(id, look.kernel, counted) : [];
  const kept = { restarts, killedUpTo: Math.max(known?.killedUpTo ?? 0, ...kills.map((kill) => kill.at)), oomSeen: oomKilled };
  return { id, kept, rise: riseOf(container, { look, rose, kills }) };
}

/**
 * The rise of a container by what was `found`: none without a restart or a kill. Docker's flag stays true on a stopped container, so a kill the lines cannot show is taken only when the flag is new. PURE.
 * @param container the container now
 * @param container.id its id
 * @param container.name its name
 * @param container.oomKilled whether Docker says it was killed for memory
 * @param container.limitBytes its memory limit
 * @param found what the look found of it
 */
function riseOf({ id, name, oomKilled, limitBytes }: StoreContainer, found: Found): Rise[] {
  const { look, rose, kills } = found;
  const { kernel, record, at } = look;
  const isUnreadKill = oomKilled && "unread" in kernel && record.containers[id]?.oomSeen !== true;
  if (!isUnreadKill && rose === 0 && kills.length === 0) return [];
  return [{ name, at, restarts: rose, kills, limitBytes, ...("unread" in kernel ? { unread: kernel.unread } : {}) }];
}

/**
 * The kills after `after` of a task of the container `id`, by the `kernel`'s lines. Only a line whose `task_memcg` holds the whole id counts, so a kill inside a limit a test set on its own scope never does. PURE.
 */
function killsOf(id: string, kernel: KernelRead, after: number): Kill[] {
  if ("unread" in kernel) return [];
  return kernel.lines
    .filter(({ at, message }) => at > after && /\btask_memcg=([^,]*)/.exec(message)?.[1]?.includes(id) === true)
    .map(({ at, message }) => ({ at, ownLimit: message.includes("constraint=CONSTRAINT_MEMCG,") }));
}
