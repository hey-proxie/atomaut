/** module: the questions the board asks of one queue, each as one reader, and the queue's shapes they are asked in (HEY-716). PURE */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { OverlapApi } from "./api.types.ts";
import type { Reader, Shape } from "./readers.types.ts";

const FREE_PLACES = 14;

const queuedOf = ({ entries }: Queue): readonly Entry[] => entries.filter((entry) => entry.phase === "queued");

const clockOf = ({ entries }: Queue): number => Math.max(0, ...entries.map((entry) => entry.queuedAt ?? 0)) + 1;

const startsOf: Reader["ask"] = (api, queue) => api.nextStarts(queue, { load: 0, cores: 1, now: clockOf(queue) }).map(({ ticket, overlapStack }) => [ticket.key, overlapStack ?? null]);

const hitsOf = (api: OverlapApi, entry: Entry, entries: readonly Entry[]): unknown[] =>
  api.overlapHits(entry, entries).map(({ holder, wait, repo, shared }) => [holder.ticket.key, wait, repo, shared]);

/** The readers of one turn of the board, in the order a pass asks them: the starts, then what is recorded of each wait. */
export const TURN_READERS: readonly Reader[] = [
  { name: "starts", ask: startsOf },
  { name: "waits", ask: (api, queue) => queuedOf(queue).map((entry) => api.overlapWait(entry, queue.entries)) },
  { name: "reservations", ask: (api, queue) => queuedOf(queue).map((entry) => api.reservedBy(entry, queue.entries)) },
  { name: "file waits", ask: (api, queue) => queuedOf(queue).map((entry) => [api.waitedFiles(entry, queue.entries), api.fileWaits(entry, queue.entries)]) },
  { name: "overlaps", ask: (api, queue) => queuedOf(queue).map((entry) => hitsOf(api, entry, queue.entries)) },
  { name: "wait cycles", ask: (api, queue) => [api.waitCycles(queue.entries), queuedOf(queue).map((entry) => api.overlapHolders(entry, queue.entries))] },
];

/** What else the rule answers, which no pass asks of every run: compared between checkouts, and not counted as a turn. */
export const OTHER_READERS: readonly Reader[] = [
  { name: "stacks", ask: (api, queue) => queuedOf(queue).map((entry) => api.overlapStackOf(entry, queue.entries)) },
  { name: "claims shown", ask: (api, queue) => queuedOf(queue).map((entry) => api.heldClaims(queue.entries, [entry])) },
  { name: "cut lists", ask: (api, queue) => queuedOf(queue).map((entry) => api.cutListNote(entry, queue.entries)) },
  { name: "waiters", ask: (api, queue) => queue.entries.map(({ ticket }) => [...api.waitersOn(ticket.key, queue.entries)]) },
];

const reserving = (entry: Entry): Entry => (entry.phase === "queued" ? { ...entry, reservedSince: entry.reservedSince ?? entry.queuedAt ?? 0 } : entry);

const withFreePlaces = (queue: Queue): Queue => ({ ...queue, paused: false, max: queue.entries.length + FREE_PLACES });

/** The queue as it is, with places free, and with places free and every queued run holding a reservation. */
export const SHAPES: readonly Shape[] = [
  { name: "as read", of: (queue) => ({ ...queue, paused: false }) },
  { name: "free places", of: withFreePlaces },
  { name: "all reserving", of: (queue) => ({ ...withFreePlaces(queue), entries: queue.entries.map(reserving) }) },
];

/** Every answer `api` gives to every reader, for each shape of `queue`, as text by "shape: reader". Each shape is a copy of its own, so nothing remembered of another is used. */
export const answersOf = (api: OverlapApi, queue: Queue): Record<string, string> =>
  Object.fromEntries(SHAPES.flatMap((shape) => {
    const shaped = structuredClone(shape.of(queue));
    return [...TURN_READERS, ...OTHER_READERS].map((reader): [string, string] => [`${shape.name}: ${reader.name}`, JSON.stringify(reader.ask(api, shaped))]);
  }));
