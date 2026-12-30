/**
 * What one child process does: one run of one checkout's index or ingest, with what it took.
 */

import { existsSync, readFileSync } from "node:fs";

import type { Answer,Found, Request } from "./child-ingest.types.ts";
import { moduleOf } from "./module-of.ts";

const MS_PER_SECOND = 1000;

const MICROS_PER_SECOND = 1_000_000;

export const BYTES_PER_KB = 1024;

export const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

const NO_DUPLICATES: Found = { duplicates: [], extra: 0 };

/** The run `request` asks for, in this process, with what it took. */
export async function inChild(request: Request): Promise<Answer> {
  const written = bytesWritten();
  const cpu = process.cpuUsage();
  const start = performance.now();
  const found = request.action === "index" ? await buildIndex(request) : await runIngest(request);
  const used = process.cpuUsage(cpu);
  return {
    wall: (performance.now() - start) / MS_PER_SECOND, cpu: (used.user + used.system) / MICROS_PER_SECOND, peakMb: process.resourceUsage().maxRSS / BYTES_PER_KB,
    writtenMb: (bytesWritten() - written) / BYTES_PER_MB, ...found,
  };
}

/** The bytes this process has handed to `write`, or 0 where `/proc` is absent. */
function bytesWritten(): number {
  if (!existsSync("/proc/self/io")) return 0;
  return Number(/^wchar: (\d+)$/m.exec(readFileSync("/proc/self/io", "utf8"))?.[1] ?? 0);
}

async function buildIndex({ checkout, storePath }: Request): Promise<Found> {
  const { openTraceIndex } = await moduleOf(checkout, "src/trace/store.ts");
  openTraceIndex(storePath).close();
  return NO_DUPLICATES;
}

/**
 * The ingest as the clock's `--ingest` runs it, with the duplicate check that checkout makes: on an hourly run before the index, on every run after.
 * @param request the `checkout` to run, the `storePath` to run it over, the `inputs` it reads and the `now` it runs at
 * @param request.checkout the checkout whose ingest runs
 * @param request.storePath the copy of the store
 * @param request.inputs the snapshot it reads
 * @param request.now the time of the run
 */
async function runIngest({ checkout, storePath, inputs, now }: Request): Promise<Found> {
  const { ingestTranscripts } = await moduleOf(checkout, "src/trace/trace.ts");
  const { parseLedger } = await moduleOf(checkout, "src/readings/wakes-per-row.ts");
  const { ledgerFile, ...rest } = inputs;
  const ledger = existsSync(ledgerFile) ? parseLedger(readFileSync(ledgerFile, "utf8")) : [];
  const run = ingestTranscripts({ ...rest, ledger, storePath, now, light: true });
  const found = run.duplicates ?? (run.report.rekeyed ? await duplicatesIn(checkout, storePath) : null);
  return found ? { duplicates: [...found.ids] as [string, number][], extra: found.extra as number } : NO_DUPLICATES;
}

/**
 * The duplicate ids the store at `storePath` holds, as the checkout's own store module finds them.
 * @param checkout the checkout whose store module is used
 * @param storePath the store that is read
 */
async function duplicatesIn(checkout: string, storePath: string) {
  const { duplicateIds } = await moduleOf(checkout, "src/trace/store.ts");
  return duplicateIds(storePath);
}
