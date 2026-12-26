// @ts-check
/**
 * ONCE PER TICK OF THE GATE: retry what is due, then read the budget, for each account directory.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { spawnQueued, poolLeftOfQueued, retryDue, QUEUE_DIR } from "./retry-queue.ts";
import { recordPoolAlarms } from "./pool-alarms.ts";
import type { QueueTickOptions, TickDirectoryInput } from "./queue-tick.types.ts";

/**
 * The account config directories whose ledgers and queues the gate reads. NEVER the person's `~/.config/gh`: the gate does not act as the human, so it retries no call there.
 * @param home the directory that holds the `workers` and `leads` account folders
 */
const accountDirectories = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh")];

/**
 * ONCE PER TICK: make every queued call whose reset has passed, write the 70% incident for any pool past it. Returns the lines for the tick log, none when nothing
 * was queued and nothing alarmed. A queue that cannot be read is said, never skipped silently, and the ledger and the other account are still read.
 * @param [deps]
 * @param deps.home the string
 * @param deps.nowMs the number
 * @param deps.run the RunQueued
 * @param deps.poolLeftOf the PoolLeftOf
 */
export function ghQueueTick({ home = process.env.A11Y_GH_QUEUE_HOME ?? homedir(), nowMs = Date.now(), run = spawnQueued, poolLeftOf = poolLeftOfQueued(run) }: QueueTickOptions = {}): string[] {
  if (process.env.A11Y_GH_QUEUE === "off") return [];
  const said: string[] = [];
  const accounts = accountDirectories(home);
  for (const directory of [...accounts, join(home, ".config", "gh")]) {
    tickOneDirectory({ dir: directory, isAccount: accounts.includes(directory), nowMs, run, poolLeftOf, said });
  }
  return said;
}

function tickOneDirectory(input: TickDirectoryInput): void {
  const { dir, said } = input;
  try {
    if (input.isAccount) said.push(...retryLines(input));
    said.push(...alarmLines(input));
  } catch (error) {
    said.push(`gh-queue: could not read ${dir}: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}`);
  }
}

/**
 * The lines the account's queue gives for one tick: one per call the tick made.
 * @param input the tick's directory input: the account directory, the time, the runner and the pool reader
 */
function retryLines(input: TickDirectoryInput): string[] {
  const { dir, nowMs, run, poolLeftOf } = input;
  const outcomes = retryDue(join(dir, QUEUE_DIR), { nowMs, run, poolLeftOf });
  return outcomes.map((o) => `gh-queue: ${o.event} ${o.id} [${o.command}] in ${dir}: ${o.detail}`);
}

/**
 * The lines the account's ledger gives for one tick: one per pool incident written.
 * @param input the tick's directory input: the directory and the time
 */
function alarmLines(input: TickDirectoryInput): string[] {
  const { dir, nowMs } = input;
  return recordPoolAlarms(join(dir, "gh-calls.tsv"), nowMs).map((line) => `gh-queue: pool alarm in ${dir}: ${line.split("\t", 8)[7]}`);
}
