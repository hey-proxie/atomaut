// @ts-check
/**
 * ONCE PER TICK OF THE GATE: retry what is due, then read the budget, for each account directory.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { spawnQueued, poolLeftOfQueued, type RunQueued, type PoolLeftOf, retryDue, QUEUE_DIR } from "./retry-queue.ts";
import { recordPoolAlarms } from "./pool-alarms.ts";

/**
 * The account config directories whose ledgers and queues the gate reads. NEVER the person's `~/.config/gh`: the gate does not act as the human, so it retries no call there.
 * @param home the directory that holds the `workers` and `leads` account folders
 */
const accountDirs = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh")];

/**
 * ONCE PER TICK: make every queued call whose reset has passed, write the 70% incident for any pool past it. Returns the lines for the tick log, none when nothing
 * was queued and nothing alarmed. A queue that cannot be read is said, never skipped silently, and the ledger and the other account are still read.
 * @param [deps]
 * @param deps.home the string
 * @param deps.nowMs the number
 * @param deps.run the RunQueued
 * @param deps.poolLeftOf the PoolLeftOf
 */
export function ghQueueTick({ home = process.env.A11Y_GH_QUEUE_HOME ?? homedir(), nowMs = Date.now(), run = spawnQueued, poolLeftOf = poolLeftOfQueued(run) }: { home?: string; nowMs?: number; run?: RunQueued; poolLeftOf?: PoolLeftOf; } = {}): string[] {
  if (process.env.A11Y_GH_QUEUE === "off") return [];
  const said: string[] = [];
  for (const dir of [...accountDirs(home), join(home, ".config", "gh")]) {
    tickOneDir({ dir, isAccount: accountDirs(home).includes(dir), nowMs, run, poolLeftOf, said });
  }
  return said;
}

type TickDirPr = Readonly<{ dir: string; isAccount: boolean; nowMs: number; run: RunQueued; poolLeftOf: PoolLeftOf; said: string[]; }>;

function tickOneDir({ dir, isAccount, nowMs, run, poolLeftOf, said }: TickDirPr): void {
  try {
    if (isAccount) retryDue(join(dir, QUEUE_DIR), { nowMs, run, poolLeftOf }).forEach((o) => said.push(`gh-queue: ${o.event} ${o.id} [${o.command}] in ${dir}: ${o.detail}`));
    for (const line of recordPoolAlarms(join(dir, "gh-calls.tsv"), nowMs)) said.push(`gh-queue: pool alarm in ${dir}: ${line.split("\t")[7]}`);
  } catch (error) {
    said.push(`gh-queue: could not read ${dir}: ${String((error as Error)?.message ?? error).split("\n")[0]}`);
  }
}
