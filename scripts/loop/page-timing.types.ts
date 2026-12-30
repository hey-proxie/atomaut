import type { roundsOf } from "../../src/ticket-mode/page-reads/page-reads.ts";
import type { readConnections } from "../../src/ticket-mode/remote-access/connections.ts";

/** A page's rounds of reads before its first draw, as `page-reads.ts` holds them. */
export type Rounds = ReturnType<typeof roundsOf>;

/** Reads one path of the instance: its status and its answer. */
export type ReadOf = (path: string) => Promise<readonly [number, unknown]>;

/** One page's measured times in ms, and the paths of its reads that did not answer 200. */
export type PageTimes = Readonly<{ times: readonly number[]; failed: ReadonlySet<string> }>;

/** The measured times and sizes of every page over the runs. */
export type Timing = Readonly<{ runs: number; pages: Readonly<Record<string, PageTimes>>; sizes: ReadonlyMap<string, number> }>;

/** One connection the connections file names. */
export type Connection = ReturnType<typeof readConnections>["connections"][number];

/** The answer of the queue read: its entries, each naming the ticket it is for. */
export type QueueAnswer = { entries?: readonly { ticket: { key: string } }[] };

/** The times of one page while they are being collected: they grow as the runs are read. */
export type MutablePageTimes = { times: number[]; failed: Set<string> };

/** One path read of a page: its status, and the bytes it answered with. */
export type SizedRead = Readonly<{ path: string; status: number; bytes: number }>;
