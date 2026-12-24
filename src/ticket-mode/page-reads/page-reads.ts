// @ts-check
/**
 * module: what each page of the board asks of its instance before it is first drawn, and how long that takes over a slow SSH link (HEY-366). PURE, with types only for imports, so the UI's check imports it.
 *
 * A PAGE DRAWS WITHIN 1 s OVER SSH, and no check reads a clock to say so: what the product decides (the rounds of reads, the bytes, a read that waits for another) is the same on every machine, and the time is computed from it.
 * The table is held from both sides. `ui/src/shell/page-reads.test.tsx` draws each real page and holds the rounds it sends to the table's; `page-timing.test.ts` sends the table's reads to the real board and holds the bytes and the time.
 *
 * THIS IS NOT `after-merge/sidebar-reads.ts`, which lists every read a page sends on opening, whenever it sends it, so the `loop-hour` check knows the page. This lists only what comes BEFORE the draw, and in which order.
 */
import type { PageName } from "../page-reports/page-reports.ts";

/** Stands in the table for the run's own key, which is part of the path its page reads. */
const RUN_KEY = ":key";

/** The read whose answer the tracker makes the instance wait for. */
const TICKETS_READ = "/api/tickets";

/** Reads sent together: the page sends the next round only once these have answered. */
type Round = readonly string[];

/** What the shell reads on every page. `/api/connections` is left out: `ticket:ui` answers it, not the instance over SSH. */
const SHELL: Round = ["/api/config", "/api/queue", TICKETS_READ];

const SETTINGS: Round = [...SHELL, "/api/settings", "/api/plugins"];

/** A page's rounds, and the most its reads may weigh: the bytes received on the wire and the bytes of JSON they unpack to. Each ceiling is 1.5 times what the test's board sends (120 tickets, 163 runs). */
export type PageReads = Readonly<{ rounds: readonly Round[]; wireBytes: number; jsonBytes: number }>;

export const PAGE_READS: Readonly<Record<PageName, PageReads>> = {
  Tickets: { rounds: [SHELL], wireBytes: 42_000, jsonBytes: 1_097_000 },
  Runs: { rounds: [SHELL], wireBytes: 42_000, jsonBytes: 1_097_000 },
  "Run detail": { rounds: [[...SHELL, `/api/queue/${RUN_KEY}`]], wireBytes: 44_600, jsonBytes: 1_108_000 },
  Outcomes: { rounds: [[...SHELL, "/api/outcomes"]], wireBytes: 42_500, jsonBytes: 1_097_000 },
  Lessons: { rounds: [[...SHELL, "/api/lessons"]], wireBytes: 42_400, jsonBytes: 1_097_000 },
  "Settings, Models": { rounds: [SETTINGS], wireBytes: 85_000, jsonBytes: 1_308_000 },
  "Settings, Workers": { rounds: [SETTINGS], wireBytes: 85_000, jsonBytes: 1_308_000 },
  "Settings, Machine": { rounds: [SETTINGS], wireBytes: 85_000, jsonBytes: 1_308_000 },
  Plugins: { rounds: [SETTINGS], wireBytes: 85_000, jsonBytes: 1_308_000 },
};

/**
 * The rounds of a page, with the run's own read naming `key`.
 * @param page which page draws
 * @param key the ticket key of the run the Run detail page shows
 */
export const roundsOf = (page: PageName, key: string): readonly Round[] => PAGE_READS[page].rounds.map((round) => round.map((path) => path.replace(RUN_KEY, encodeURIComponent(key))));

/** A page draws within this over SSH. */
export const DRAW_BUDGET_MS = 1000;
/** Opening the SSH tunnel, paid by the first load. */
const TUNNEL_MS = 150;
const ROUND_TRIP_MS = 80;
/** A read takes one round trip to open its SSH channel and one for its request. */
const TRIPS_PER_ROUND = 2;
/** How long the tracker takes to list the tickets (the host's took 0.6 s). */
const TRACKER_MS = 600;
/** 10 Mbit/s. */
const BYTES_PER_MS = 1250;

/** The first load of a page over the link, term by term, in ms. */
export type DrawTime = Readonly<{ tunnel: number; roundTrips: number; tracker: number; transfer: number; total: number }>;

/**
 * How long a first load takes. Every read of a round is charged to the draw.
 * @param rounds the page's rounds of reads
 * @param wireBytes the bytes its reads receive on the wire
 */
export function drawTime(rounds: readonly Round[], wireBytes: number): DrawTime {
  const roundTrips = rounds.length * TRIPS_PER_ROUND * ROUND_TRIP_MS;
  const tracker = rounds.filter((round) => round.includes(TICKETS_READ)).length * TRACKER_MS;
  const transfer = wireBytes / BYTES_PER_MS;
  return { tunnel: TUNNEL_MS, roundTrips, tracker, transfer, total: TUNNEL_MS + roundTrips + tracker + transfer };
}
