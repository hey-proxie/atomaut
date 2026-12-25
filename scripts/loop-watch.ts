/** It only reads: nothing is written, and the instance is not restarted. */
import { boardKeyPath, readBoardKey } from "../src/ticket-mode/remote-access/board-key.ts";
import { readTicketSettings } from "../src/ticket-mode/settings/settings.ts";
import type { Health, Sample, Summary, TimedAnswer } from "./loop-watch.types.ts";
import type { LoopReading } from "../src/ticket-mode/instance-health/loop-delay.types.ts";

/** The after-merge target: the p99 the board shows stays under this, in ms. */
export const SHOWN_LIMIT_MS = 100;
const TIMED = ["/api/config", "/api/tickets", "/api/queue"];
const READ_TIMEOUT_MS = 90_000;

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
  const answered = reads.filter((read): read is [string, number] => read[1] !== null).map(([route, ms]) => ({ route, ms: Math.round(ms) }));
  const worstMs = Math.max(-Infinity, ...answered.map((read) => read.ms));
  const worstRead = answered.find((read) => read.ms === worstMs) ?? null;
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
    await sleep(clampedWait(everyMs, until));
  }
  return samples;
}

/**
 * How long to wait before the next look: `everyMs`, or less when `until` comes sooner, and never less than none.
 * @param everyMs the interval between looks
 * @param until the time, in milliseconds since the epoch, the looks end at
 * @returns the milliseconds to wait
 */
const clampedWait = (everyMs: number, until: number): number => Math.max(0, Math.min(everyMs, until - Date.now()));

const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

async function look(port: number, key: string): Promise<Sample> {
  const read = (path: string) => readOrNull(`http://127.0.0.1:${port}${path}`, key);
  const timed = await Promise.all(TIMED.map(async (route) => {
    const answer = await read(route);
    return [route, answer?.ms ?? null] as const;
  }));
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

async function answeredRead(url: string, key: string, started: number): Promise<TimedAnswer> {
  const response = await fetch(url, { headers: { "x-ticket-token": key }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  const body = await response.text();
  return { ms: performance.now() - started, ok: response.ok, body };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    await watch(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`loop-watch: ${Error.isError(error) ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
