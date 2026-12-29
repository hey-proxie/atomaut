// @ts-check
/**
 * The chains of parked findings (HEY-324): one for each root ticket with findings waiting in the backlog. A parked ticket leaves its chain once it has been on the board or has ended in the tracker; its parked mark stays, so the
 * board never queues it by itself later.
 */
import { present } from "../../../lib/present.ts";
import { loadLedger } from "../ledger.ts";
import type { Descent, FilingLedger } from "../ledger.types.ts";
import type { Chain, Queued, RetireReads, Waiting } from "./chains.types.ts";
import { isExempt } from "./exempt.ts";
import { parentIn } from "./line.ts";

/** How often at most the tracker is asked whether a parked ticket has ended. */
export const ENDED_CHECK_MS = 60 * 60 * 1000;

/** The state types of an ended ticket. */
const ENDED: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * The parked tickets of `ledger` that still wait, oldest first. PURE.
 * @param ledger the filing ledger
 * @param onBoard the keys that are or have been on the board
 */
const waitingIn = (ledger: FilingLedger, onBoard: ReadonlySet<string>): Waiting =>
  Object.entries(ledger.descent ?? {}).filter(([key, { parked, left }]) => parked && left !== true && !onBoard.has(key)).toSorted(([, one], [, other]) => one.at - other.at);

/**
 * One chain for each root with parked tickets waiting. PURE.
 * @param ledger the filing ledger
 * @param onBoard the keys that are or have been on the board
 */
export function chainsOf(ledger: FilingLedger, onBoard: ReadonlySet<string>): Chain[] {
  const byRoot = new Map<string, (readonly [string, Descent])[]>();
  for (const each of waitingIn(ledger, onBoard)) {
    const root = present(each[1].line.at(-1), "the root of the parked ticket's line");
    byRoot.set(root, [...(byRoot.get(root) ?? []), each]);
  }
  return [...byRoot].map(([root, members]) => ({ root, generations: Math.max(...members.map(([, { line }]) => line.length)), keys: members.map(([key]) => key), newest: present(members.at(-1), "the newest parked ticket of the chain")[1].title, since: members[0][1].at }));
}

/**
 * `ledger` with every parked ticket that left its chain marked so: one on the board at once, one ended in the tracker when it was last asked longer ago than {@link ENDED_CHECK_MS}. A failed read changes nothing of what it was asked for.
 * @param reads the ledger, the board's keys and the tracker
 */
export async function retired(reads: RetireReads): Promise<FilingLedger> {
  const { ledger, onBoard, now } = reads;
  let descent: Readonly<Record<string, Descent>> = ledger.descent ?? {};
  const gone = Object.keys(descent).filter((key) => onBoard.has(key));
  const asked = waitingIn(ledger, onBoard).map(([key]) => key);
  const isDue = asked.length > 0 && now - (ledger.descentCheckedAt ?? 0) >= ENDED_CHECK_MS;
  const types = isDue ? await stateTypesOf(reads, asked) : undefined;
  if (types !== undefined) gone.push(...asked.filter((key) => ENDED.has(types.get(key) ?? "")));
  const marked = gone.filter((key) => descent[key].parked && descent[key].left !== true);
  for (const key of marked) descent = { ...descent, [key]: { ...descent[key], left: true as const } };
  return { ...ledger, ...(marked.length > 0 && { descent }), ...(types !== undefined && { descentCheckedAt: now }) };
}

/**
 * The tickets the board never queues by itself. THROWS when the ledger cannot be read.
 * @param stateDirectory the board's state directory
 */
export const parkedKeys = (stateDirectory: string): ReadonlySet<string> => new Set(Object.entries(loadLedger(stateDirectory).descent ?? {}).filter(([, { parked }]) => parked).map(([key]) => key));

/**
 * The tickets that, queued by the board, start after every ticket with a priority: every filed finding that does not keep today's way. A finding filed before its line was recorded is told by its description. THROWS when the ledger
 * cannot be read.
 * @param stateDirectory the board's state directory
 * @param entries the queued runs
 */
export function findingKeys(stateDirectory: string, entries: readonly Queued[]): ReadonlySet<string> {
  const descent = loadLedger(stateDirectory).descent ?? {};
  const recorded = Object.entries(descent).filter(([, { exempt }]) => exempt !== true).map(([key]) => key);
  const unrecorded = entries.filter(({ ticket }) => !Object.hasOwn(descent, ticket.key) && parentIn(ticket.description) !== null && !isExempt({ ...ticket, escalation: null }));
  return new Set([...recorded, ...unrecorded.map(({ ticket }) => ticket.key)]);
}

/**
 * The state types of `keys` from the tracker, or nothing when it cannot say: nothing ended is marked then.
 * @param reads the ledger, the board's keys and the tracker
 * @param keys the keys asked of the tracker
 */
async function stateTypesOf(reads: RetireReads, keys: readonly string[]): Promise<ReadonlyMap<string, string> | undefined> {
  try {
    return await reads.stateTypes?.(keys);
  } catch {
    return undefined;
  }
}
