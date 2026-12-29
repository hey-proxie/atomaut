// @ts-check
/**
 * The journal capabilities of a board with a log store (HEY-582): `<host>-journal` for each host the store has lines from, which this host's verifier run has, since `atomaut ticket:journal` searches them. The hosts are
 * read from the store before the sweep routes parked checks, and kept for the board's other uses of the runners; `capability.ts` does no I/O and is given them.
 * @module
 */
import { readShippingHosts } from "../failure-alerts/journal.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { messageOf } from "../pool/pool-state.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { capabilityOf,CHECK_RUNNERS } from "./capability.ts";
import type { CheckRunner } from "./capability.types.ts";
import type { HostsRead } from "./journal-runners.types.ts";

/** The hosts are listed at most this often: a sweep runs each minute. */
const HOSTS_EVERY_MS = 10 * 60_000;
const SUFFIX = "-journal";
const READ_KEY = "after-merge-journal-hosts";

/** The hosts each board last read, and when. */
const memory = new WeakMap<PoolContext, HostsRead>();

/** Read the hosts of the store of `context`, when it has one and they were not read lately. A store that cannot be read keeps the hosts last read. */
export async function refreshJournalHosts(context: PoolContext): Promise<void> {
  const logs = logsOf(context);
  const held = memory.get(context);
  const isRecent = held !== undefined && context.now() - held.at < HOSTS_EVERY_MS;
  if (logs !== null && !isRecent) await readHosts(context, logs);
}

async function readHosts(context: PoolContext, logs: string): Promise<void> {
  try {
    memory.set(context, { at: context.now(), hosts: await readShippingHosts(logs, context.now()) });
    readAnswered(context, READ_KEY);
  } catch (error) {
    readMissed(context, { key: READ_KEY, words: `the hosts the monitoring store has lines from could not be read: ${messageOf(error)}`, undone: "After-merge checks that wait for a journal keep the hosts last read" });
  }
}

/** The runners of the board of `context`: the ones it starts with, and those of the journals its store was last read to hold. */
export const checkRunnersOf = (context: PoolContext): CheckRunner[] => [...CHECK_RUNNERS, ...journalRunners(memory.get(context)?.hosts ?? [])];

/** The runner that has the journals of `hosts`, or none for no host. PURE. */
export function journalRunners(hosts: readonly string[]): CheckRunner[] {
  const has = hosts.flatMap((host) => journalCapabilityOf(host) ?? []);
  return has.length === 0 ? [] : [{ name: "this host's verifier run", has }];
}

/** The capability to search `host`'s journal, or null for a name no capability can hold. PURE. */
export const journalCapabilityOf = (host: string): string | null => capabilityOf(`${host.replaceAll(".", "-")}${SUFFIX}`);

/** Whether `capability` is a journal the board of `context` cannot yet say it lacks: it has a store whose hosts were never read, so no ticket is filed for it. */
export const isJournalUnread = (context: PoolContext, capability: string): boolean => capability.endsWith(SUFFIX) && logsOf(context) !== null && !memory.has(context);

const logsOf = (context: PoolContext): string | null => context.settings.monitoring?.logs ?? null;
