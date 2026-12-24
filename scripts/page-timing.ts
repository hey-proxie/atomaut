/**
 * Nothing is written: the script only reads the instance.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { boardKeyPath } from "../src/ticket-mode/remote-access/board-key.ts";
import { createConnections, readConnections } from "../src/ticket-mode/remote-access/connections.ts";
import { proxy } from "../src/ticket-mode/remote-access/remote-proxy.ts";
import { readTicketSettings } from "../src/ticket-mode/settings/settings.ts";

/** The reads the shell makes on every page, then each page's own. */
const SHELL = ["/api/config", "/api/queue"];
const SETTINGS = [...SHELL, "/api/settings", "/api/plugins"];
export const PAGES: Readonly<Record<string, readonly string[]>> = {
  Tickets: [...SHELL, "/api/tickets", "/api/writer"],
  Runs: SHELL,
  Settings: SETTINGS,
  Machine: SETTINGS,
  Models: SETTINGS,
  Workers: SETTINGS,
  Plugins: SETTINGS,
};

/** Reads one path of the instance: its status and its answer. */
export type ReadOf = (path: string) => Promise<readonly [number, unknown]>;

type PageTimes = Readonly<{ times: readonly number[]; failed: ReadonlySet<string> }>;
export type Timing = Readonly<{ runs: number; pages: Readonly<Record<string, PageTimes>>; sizes: ReadonlyMap<string, number> }>;

/**
 * A run's page: the shell's reads, and the run's own full read.
 *
 * @param key the ticket key of the run
 */
export const runPage = (key: string): readonly string[] => [...SHELL, `/api/queue/${encodeURIComponent(key)}`];

/**
 * The nearest-rank percentile of `sorted`.
 *
 * @param sorted the times, in ascending order
 * @param p the percentile, from 0 to 100
 */
export const percentile = (sorted: readonly number[], p: number): number => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
const ms = (value: number): string => `${Math.round(value)}`.padStart(7);
const size = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(2)} MB` : `${(bytes / 1000).toFixed(1)} KB`);

/**
 * The connection is opened in this process, as `ticket:ui` opens it, so no browser and no paired session is needed.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({ options: { connection: { type: "string" }, runs: { type: "string", default: "20" } } });
  const runs = wholeRuns(values.runs);
  const settings = readTicketSettings();
  const { connection, all } = chosenConnection(values.connection);
  const connections = createConnections(all, { local: { port: settings.port, keyPath: boardKeyPath(settings.stateDir) } });
  await timeThenClose(connections, connection, runs);
}

function wholeRuns(text: string): number {
  const runs = Number(text);
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a whole number of 1 or more, not ${text}`);
  return runs;
}

type Connection = ReturnType<typeof readConnections>["connections"][number];

/** The connection `wanted` names, or the first one, and all of them. */
function chosenConnection(wanted: string | undefined) {
  const read = readConnections();
  if (read.refusal !== null) throw new Error(read.refusal);
  const name = wanted ?? read.connections[0]?.name;
  const connection = read.connections.find((candidate) => candidate.name === name);
  if (connection === undefined) throw new Error(`no connection ${name ?? ""}: the connections are ${read.connections.map((candidate) => candidate.name).join(", ")}`);
  return { connection, all: read.connections };
}

/**
 * The tunnel is this process's own, so it is closed on exit.
 *
 * @param connections the opened connections
 * @param connection the one being timed
 * @param runs how many times each page is read
 */
async function timeThenClose(connections: ReturnType<typeof createConnections>, connection: Connection, runs: number): Promise<void> {
  try {
    await printTiming((path) => proxy(connections, connection.name, { request: { method: "GET", path, body: null } }), connection, runs);
  } finally {
    connections.close();
  }
}

async function printTiming(readOf: ReadOf, connection: Connection, runs: number): Promise<void> {
  const [, queue] = await readOf("/api/queue");
  const key = (queue as { entries?: readonly { ticket: { key: string } }[] })?.entries?.at(-1)?.ticket.key;
  const timing = await timePages(readOf, runs, key === undefined ? PAGES : { ...PAGES, Run: runPage(key) });
  console.log(reportOf(timing, `connection ${connection.name} (${connection.kind})`));
}

/**
 * The report: a line per page with its first run, p50 and p95 in ms and any read that did not answer 200, then each read's size.
 *
 * @param timing the measured times and sizes
 * @param heading the line that names the connection
 */
export function reportOf(timing: Timing, heading: string): string {
  const lines = [`${heading}, ${timing.runs} runs of each page`, `${"page".padEnd(10)}${"first".padStart(7)}${"p50".padStart(7)}${"p95".padStart(7)}  ms`];
  for (const [page, timesOfPage] of Object.entries(timing.pages)) lines.push(pageLine(page, timesOfPage));
  lines.push(`sizes: ${[...timing.sizes].map(([path, bytes]) => `${path} ${size(bytes)}`).join(", ")}`);
  return lines.join("\n");
}

function pageLine(page: string, { times, failed }: PageTimes): string {
  const sorted = [...times].sort((a, b) => a - b);
  const failures = failed.size === 0 ? "" : `  not 200: ${[...failed].join(", ")}`;
  return `${page.padEnd(10)}${ms(times[0])}${ms(percentile(sorted, 50))}${ms(percentile(sorted, 95))}${failures}`;
}

/**
 * Every page's reads (`pages`: the pages above unless a test names its own), `runs` times over, one page after another.
 * The first run of each page includes opening the connection, which is the first load. It takes any reader, so a measurement
 * of a scratch instance can use it too.
 *
 * @param readOf reads one path of the instance
 * @param runs how many times each page is read
 * @param pages the paths each page reads
 */
export async function timePages(readOf: ReadOf, runs: number, pages: Readonly<Record<string, readonly string[]>> = PAGES): Promise<Timing> {
  const timed = Object.fromEntries(Object.keys(pages).map((page) => [page, { times: [] as number[], failed: new Set<string>() }]));
  const sizes = new Map<string, number>();
  for (let run = 0; run < runs; run += 1) {
    for (const [page, paths] of Object.entries(pages)) recordPage(timed[page], sizes, await timePage(readOf, paths));
  }
  return { runs, pages: timed, sizes };
}

function recordPage(page: { times: number[]; failed: Set<string> }, sizes: Map<string, number>, { ms, reads }: Awaited<ReturnType<typeof timePage>>): void {
  page.times.push(ms);
  for (const { path, status, bytes } of reads) {
    if (status !== 200) page.failed.add(`${path} ${status}`);
    else sizes.set(path, bytes);
  }
}

/**
 * A page's reads, made at once; its time is the slowest's.
 *
 * @param readOf reads one path of the instance
 * @param paths the paths the page reads
 */
async function timePage(readOf: ReadOf, paths: readonly string[]) {
  const started = performance.now();
  const reads = await Promise.all(paths.map(async (path) => {
    const [status, value] = await readOf(path);
    return { path, status, bytes: Buffer.byteLength(JSON.stringify(value)) };
  }));
  return { ms: performance.now() - started, reads };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main().then(() => process.exit(0), (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
