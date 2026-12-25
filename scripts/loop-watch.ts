/** It only reads: nothing is written, and the instance is not restarted. */
import { boardKeyPath, readBoardKey } from "../src/ticket-mode/remote-access/board-key.ts";
import type { BlockingSite } from "../src/ticket-mode/instance-health/blocking-ledger.ts";
import type { LoopReading } from "../src/ticket-mode/instance-health/loop-delay.types.ts";
import { readTicketSettings } from "../src/ticket-mode/settings/settings.ts";

/** The after-merge target: the p99 the board shows stays under this, in ms. */
export const SHOWN_LIMIT_MS = 100;
const TIMED = ["/api/config", "/api/tickets", "/api/queue"];
const READ_TIMEOUT_MS = 90_000;

/** What `/api/health` answers, from this release's instance (`board` only) or a later one's (`requests` beside it). */
type Health = Readonly<{ loop: Readonly<{ requests?: LoopReading; board?: LoopReading }>; blocking?: readonly BlockingSite[] }>;

/** One look at the instance: each timed read's ms (null when it got no answer), and its health, or null when it gave none. */
export type Sample = Readonly<{ at: number; reads: Readonly<Record<string, number | null>>; health: Health | null }>;

export type Summary = Readonly<{
  samples: number;
  /** The worst p99 the board's line showed, in ms, or null when no health was read. */
  worstShownP99Ms: number | null;
  worstRead: Readonly<{ route: string; ms: number }> | null;
  /** Reads that got no answer. */
  unanswered: number;
  blocking: readonly BlockingSite[];
  pass: boolean;
}>;

async function watch(argv: readonly string[]): Promise<void> {
  const minutes = numberFlag(argv, "--minutes", 60);
  const everyMs = numberFlag(argv, "--every", 30) * 1000;
  const summary = summarise(await samplesOver(minutes, everyMs));
  process.stdout.write(argv.includes("--json") ? `${JSON.stringify(summary, null, 2)}\n` : report(summary));
  process.exitCode = summary.pass ? 0 : 1;
}

/**
 * The reading the board's line shows: the request thread's, else the board loop's. PURE.
 * @param health the instance's `/api/health` answer
 */
export const shownReading = (health: Health): LoopReading | undefined => health.loop.requests ?? health.loop.board;

/**
 * What the samples come to. The blocking sites are the last health's: the ledger counts from the instance's start. PURE.
 * @param samples the looks at the instance, oldest first
 */
export function summarise(samples: readonly Sample[]): Summary {
  const shown = shownP99s(samples);
  const reads = samples.flatMap((sample) => Object.entries(sample.reads));
  const answered = reads.flatMap(([route, ms]) => (ms === null ? [] : [{ route, ms: Math.round(ms) }]));
  const worstRead = answered.reduce<Summary["worstRead"]>((worst, read) => (worst === null || read.ms > worst.ms ? read : worst), null);
  const worstShownP99Ms = shown.length === 0 ? null : Math.max(...shown);
  const last = samples.findLast((sample) => sample.health !== null)?.health;
  return { samples: samples.length, worstShownP99Ms, worstRead, unanswered: reads.length - answered.length, blocking: (last?.blocking ?? []).slice(0, 5),
    pass: worstShownP99Ms !== null && worstShownP99Ms < SHOWN_LIMIT_MS };
}

function shownP99s(samples: readonly Sample[]): number[] {
  return samples.flatMap((sample) => {
    const reading = sample.health === null ? undefined : shownReading(sample.health);
    return reading === undefined ? [] : [reading.p99Ms];
  });
}

/**
 * The summary as a person reads it. PURE.
 * @param summary what `summarise` returns
 */
export function report(summary: Summary): string {
  const { samples, worstShownP99Ms, worstRead, unanswered, blocking, pass } = summary;
  const lines = [
    `${samples} looks at the instance`,
    `the worst p99 the board showed: ${worstShownP99Ms === null ? "none read (the instance answers no /api/health)" : `${worstShownP99Ms} ms`}`,
    `the worst read: ${worstRead === null ? "none answered" : `${worstRead.route}, ${worstRead.ms} ms`}${unanswered === 0 ? "" : ` (${unanswered} reads got no answer)`}`,
    "the five sites that held the board loop the longest:",
    ...blocking.map((site) => `  ${site.site} (${site.program}): ${site.count} calls, ${site.totalMs} ms in all, the longest ${site.maxMs} ms`),
    pass ? `PASS: the p99 the board showed stayed under ${SHOWN_LIMIT_MS} ms` : `FAIL: the p99 the board showed reached ${SHOWN_LIMIT_MS} ms, or was never read`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The value of `--name` in `argv` as a positive number, or `fallback`.
 * @param argv the command-line arguments after the script's name
 * @param name the flag, such as `--minutes`
 * @param fallback the value when the flag is absent
 */
function numberFlag(argv: readonly string[], name: string, fallback: number): number {
  const at = argv.indexOf(name);
  const value = at === -1 ? fallback : Number(argv[at + 1]);
  if (!(value > 0)) throw new Error(`${name} takes a number above 0, not ${argv[at + 1]}`);
  return value;
}

/**
 * The instance is the one this machine's host file names; `ATOMAUT_HOST` points it at another, such as one started from a branch.
 * @param minutes how long to keep looking
 * @param everyMs the pause between looks, in ms
 */
async function samplesOver(minutes: number, everyMs: number): Promise<Sample[]> {
  const settings = readTicketSettings();
  const key = readBoardKey(boardKeyPath(settings.stateDir));
  const samples: Sample[] = [];
  const until = Date.now() + minutes * 60_000;
  while (Date.now() < until) {
    samples.push(await look(settings.port, key));
    await sleep(Math.max(0, Math.min(everyMs, until - Date.now())));
  }
  return samples;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

async function look(port: number, key: string): Promise<Sample> {
  const read = (path: string) => readOrNull(`http://127.0.0.1:${port}${path}`, key);
  const timed = await Promise.all(TIMED.map(async (route) => [route, (await read(route))?.ms ?? null] as const));
  const health = await read("/api/health");
  return { at: Date.now(), reads: Object.fromEntries(timed), health: health?.ok === true ? (JSON.parse(health.body) as Health) : null };
}

async function readOrNull(url: string, key: string): Promise<Awaited<ReturnType<typeof answeredRead>> | null> {
  const started = performance.now();
  try {
    return await answeredRead(url, key, started);
  } catch {
    return null;
  }
}

async function answeredRead(url: string, key: string, started: number): Promise<Readonly<{ ms: number; ok: boolean; body: string }>> {
  const response = await fetch(url, { headers: { "x-ticket-token": key }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  const body = await response.text();
  return { ms: performance.now() - started, ok: response.ok, body };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    await watch(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`loop-watch: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
  }
}
