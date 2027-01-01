// @ts-check
/**
 * The journal capabilities of a board with a log store (HEY-582): `<host>-journal` for each host the store has lines from, which this host's verifier run has, since `atomaut ticket:journal` searches them. So does it have
 * `<host>-doctor` (HEY-653) for each host whose doctor rows the store holds. The hosts are
 * read from the store before the sweep routes parked checks, and kept for the board's other uses of the runners; `capability.ts` does no I/O and is given them.
 * @module
 */
import { readDoctorHosts, readShippingHosts } from "../../failure-alerts/journal.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { CAPABILITY_CHARS, capabilityOf, CHECK_RUNNERS, VERIFIER_RUNNER } from "./capability.ts";
import type { CheckRunner } from "./capability.types.ts";
import type { HostsRead } from "./journal-runners.types.ts";

/** The hosts are listed at most this often: a sweep runs each minute. */
const HOSTS_EVERY_MS = 10 * 60_000;
const JOURNAL = "-journal";
const DOCTOR = "-doctor";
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
    memory.set(context, await hostsRead(logs, context.now()));
    readAnswered(context, READ_KEY);
  } catch (error) {
    readMissed(context, { key: READ_KEY, words: `the hosts the monitoring store has lines from could not be read: ${messageOf(error)}`, undone: "After-merge checks that wait for a journal keep the hosts last read" });
  }
}

async function hostsRead(logs: string, at: number): Promise<HostsRead> {
  const [hosts, doctorHosts] = await Promise.all([readShippingHosts(logs, at), readDoctorHosts(logs, at)]);
  return { at, hosts, doctorHosts };
}

/** The runners of the board of `context`: the ones it starts with, and those of the journals its store was last read to hold. */
export const checkRunnersOf = (context: PoolContext): CheckRunner[] => [...CHECK_RUNNERS, ...journalRunners(memory.get(context)?.hosts ?? [], memory.get(context)?.doctorHosts ?? [])];

/** The runner that has the journals of `hosts` and the doctor rows of `doctorHosts`, or none for no host. PURE. */
export function journalRunners(hosts: readonly string[], doctorHosts: readonly string[] = []): CheckRunner[] {
  const has = [...hosts.flatMap((host) => journalCapabilityOf(host) ?? []), ...doctorHosts.flatMap((host) => hostCapabilityOf(host, DOCTOR) ?? [])];
  return has.length === 0 ? [] : [{ name: VERIFIER_RUNNER, has }];
}

/** The capability to search `host`'s journal, or null for a name with no letter or digit. PURE. */
export const journalCapabilityOf = (host: string): string | null => hostCapabilityOf(host, JOURNAL);

/** `host`'s capability that ends in `suffix`: the name in lower case, each run of other characters a hyphen, cut to fit a capability. Null for a name with no letter or digit. PURE. */
function hostCapabilityOf(host: string, suffix: string): string | null {
  const words = host.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== "").join("-");
  return capabilityOf(`${words.slice(0, CAPABILITY_CHARS - suffix.length).replace(/-$/, "")}${suffix}`);
}

/** The runners a verdict that parks a check on `capability` is judged by: a journal or a doctor the board of `context` cannot yet say it lacks counts as had, so the check is not closed failed for want of it. */
export function verdictRunnersOf(context: PoolContext, capability: string): CheckRunner[] {
  const unread = isJournalUnread(context, capability) ? [{ name: VERIFIER_RUNNER, has: [capability] }] : [];
  return [...checkRunnersOf(context), ...unread];
}

/** Whether `capability` is a journal or a doctor the board of `context` cannot yet say it lacks: it has a store whose hosts were never read, so no ticket is filed for it. */
export const isJournalUnread = (context: PoolContext, capability: string): boolean => [JOURNAL, DOCTOR].some((suffix) => capability.endsWith(suffix)) && logsOf(context) !== null && !memory.has(context);

const logsOf = (context: PoolContext): string | null => context.settings.monitoring?.logs ?? null;
