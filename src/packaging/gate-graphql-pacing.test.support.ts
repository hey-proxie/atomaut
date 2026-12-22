/**
 * Split out of `src/packaging/gate-graphql-pacing.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: HOME, MINUTE, NOW, PACED_LANES, SKIPPED_PRIMARY, answer, partialSaid, probe, scope, webhookTick, withScratch.
 */
// @ts-check

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OTHER_SCOPES_MEMORY } from "../work-gate/pacing.ts";
import { type GateFacts } from "../work-gate/reads.ts";
import type { Scope as TickScope } from "../event-queue.ts";
import type { Scope } from "../work-gate/vocabulary.ts";
import { exitPartial } from "../work-gate/tick/tick-decisions-and-flags.ts";

export const MINUTE = 60_000;

export const NOW = Date.parse("2026-10-12T12:00:00Z");

export /** A `gh api graphql -i` answer carrying the pool's headers, as `poolFromHeaders` reads them. */
const answer = (remaining: number) => `HTTP/2.0 200 OK\nX-Ratelimit-Limit: 5000\nX-Ratelimit-Remaining: ${remaining}\nX-Ratelimit-Resource: graphql\nX-Ratelimit-Reset: 1800000000\n\n{"data":{}}`;

export /** A `run` that answers with `remaining` and counts its calls, so "the probe was never made" is itself a checked fact. */
function probe(remaining: number | null) {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (remaining === null) throw Object.assign(new Error("refused"), { stdout: "" });
    return answer(remaining);
  };
  return { run, calls };
}

export /** A declared other repository: its key, and the code and tracker repositories it names. */
const scope = (key: string, code: string | null, tracker: string | null): Scope => ({ key, code: code === null ? null : { repo: code }, tracker: tracker === null ? null : { repo: tracker } });

export /**
 * A WEBHOOK TICK, as the gate reads it: the event queue named `named`, the memory holds `memory` (each key's last whole read), and the flag is `on`.
 * `dir` holds the two files the gate reads from disk, so the tick goes through `readTickScopes` and the memory reader, as it does live.
 */
function webhookTick(dir: string, { named, memory, on = true }: { named: TickScope[]; memory: Record<string, number>; on?: boolean; }): GateFacts {
  const tickScopesPath = join(dir, "tick-scopes.json");
  const memoryPath = join(dir, OTHER_SCOPES_MEMORY);
  writeFileSync(tickScopesPath, JSON.stringify({ version: 1, scopes: named }));
  writeFileSync(memoryPath, JSON.stringify({ version: 1, readAtMs: memory }));
  return { on, webhook: true, tickScopesPath, memoryPath, nowMs: NOW };
}

export /** A scratch directory for one test's files, removed when the test ends. */
function withScratch(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "gate-webhook-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const HOME = scope("", "org/home-code", "org/home-rows");

export const SKIPPED_PRIMARY = { promotableRows: null, chairmanBlocked: null, openRowsRead: null };

export /** What `exitPartial` wrote and the code it exited with, with `process.exit` and stderr stood in for. */
function partialSaid(split: { refused: string[]; paced: string[]; }, delivered = 2) {
  const written: string[] = [];
  const realWrite = process.stderr.write, realExit = process.exit;
  process.stderr.write = ((text: string) => { written.push(String(text)); return true; }) as typeof process.stderr.write;
  let code: number | undefined;
  process.exit = ((c: number) => { code = c; throw new Error("exit"); }) as typeof process.exit;
  try {
    exitPartial(split, delivered);
  } catch (err) {
    if ((err as Error).message !== "exit") throw err;
  } finally {
    process.stderr.write = realWrite;
    process.exit = realExit;
  }
  return { line: written.join("").trim(), code };
}

export const PACED_LANES = ["the lanes of a11ign/control (no event named it, and it was read less than 15 minutes ago)", "the org-health reads"];
