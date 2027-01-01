/**
 * What the board and its host say of themselves during a check-in burst (HEY-660), with no inspector: read every half second from `/api/health`, which the board's request thread answers, and from the
 * host's disk pressure. A sample is figures and function names, never a ticket's text.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

import { readBoardClients } from "../../../src/mcp/board/board-client.ts";
import type { BoardClient } from "../../../src/mcp/board/board-client.types.ts";
import type { Sampling } from "./record.types.ts";
import type { HealthAnswer, Sample } from "./sampling.types.ts";

const EVERY_MS = 500;

/** Appends a sample to the file at `path` every half second, until stopped. */
export function startSampling(path: string): Sampling {
  const ending = new AbortController();
  const done = sampled(readBoardClients().board, path, ending.signal);
  return { stop: () => { ending.abort(); return done; } };
}

async function sampled(board: BoardClient, path: string, ended: AbortSignal): Promise<void> {
  while (!ended.aborted) await sampleThenPause(board, path);
}

async function sampleThenPause(board: BoardClient, path: string): Promise<void> {
  await append(board, path);
  await sleep(EVERY_MS);
}

/** One sample of `board` into the file at `path`. A board that does not answer leaves none, which the gap shows. */
async function append(board: BoardClient, path: string): Promise<void> {
  try {
    appendFileSync(path, `${JSON.stringify(await sampleOf(board))}\n`);
  } catch (error) {
    process.stderr.write(`no sample: ${String((error as Error).message)}\n`);
  }
}

async function sampleOf(board: BoardClient): Promise<Sample> {
  const askedAt = Date.now();
  const health = await board.read("/api/health") as HealthAnswer;
  const at = Date.now();
  return { at, tookMs: at - askedAt, ...figuresIn(health), diskFullPct: diskPressure() };
}

/** The figures of one answer of the health route: its `loop`, its `boardSnapshotAgeMs` and its `figures`. PURE. */
function figuresIn({ loop, boardSnapshotAgeMs = 0, figures }: HealthAnswer): Pick<Sample, "board" | "requests" | "snapshotAgeMs" | "holds"> {
  return { board: loop?.board ?? null, requests: loop?.requests ?? null, snapshotAgeMs: boardSnapshotAgeMs, holds: figures?.loopHolds ?? null };
}

/** The `full avg10` of the disk's pressure; null on a host that gives none. */
function diskPressure(): number | null {
  try {
    return Number(/^full avg10=([0-9.]+)/m.exec(readFileSync("/proc/pressure/io", "utf8"))?.[1]);
  } catch {
    return null;
  }
}
