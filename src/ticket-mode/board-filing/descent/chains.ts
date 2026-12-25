// @ts-check
/**
 * The chains of parked findings (HEY-324): one for each root ticket with findings waiting in the backlog. A parked ticket leaves its chain once it has been on the board or has ended in the tracker; its parked mark stays, so the
 * board never queues it by itself later.
 */
import { loadLedger } from "../ledger.ts";
import type { Descent, FilingLedger } from "../ledger.types.ts";
import { isExempt } from "./exempt.ts";
import { parentIn } from "./line.ts";

/** How often at most the tracker is asked whether a parked ticket has ended. */
export const ENDED_CHECK_MS = 60 * 60 * 1000;

/** The state types of an ended ticket. */
const ENDED: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/** A root's parked tickets that wait: how many generations deep they go, their keys (oldest first), the newest one's title and since when the oldest has waited. */
export type Chain = Readonly<{ root: string; generations: number; keys: readonly string[]; newest: string; since: number }>;

type Waiting = readonly (readonly [string, Descent])[];

/**
 * The parked tickets of `ledger` that still wait, oldest first. PURE.
 * @param ledger the filing ledger
 * @param onBoard the keys that are or have been on the board
 */
const waitingIn = (ledger: FilingLedger, onBoard: ReadonlySet<string>): Waiting =>
  Object.entries(ledger.descent ?? {}).filter(([key, { parked, left }]) => parked && left !== true && !onBoard.has(key)).sort(([, one], [, other]) => one.at - other.at);

/**
 * One chain for each root with parked tickets waiting. PURE.
 * @param ledger the filing ledger
 * @param onBoard the keys that are or have been on the board
 */
export function chainsOf(ledger: FilingLedger, onBoard: ReadonlySet<string>): Chain[] {
  const byRoot = new Map<string, (readonly [string, Descent])[]>();
  for (const each of waitingIn(ledger, onBoard)) byRoot.set(each[1].line.at(-1)!, [...(byRoot.get(each[1].line.at(-1)!) ?? []), each]);
  return [...byRoot].map(([root, members]) => ({ root, generations: Math.max(...members.map(([, { line }]) => line.length)), keys: members.map(([key]) => key), newest: members.at(-1)![1].title, since: members[0][1].at }));
}

/** What retiring reads: the ledger, the keys that are or have been on the board, the time, and the tracker's state types when it has them. */
export type RetireReads = Readonly<{ ledger: FilingLedger; onBoard: ReadonlySet<string>; now: number; stateTypes?: (keys: readonly string[]) => Promise<ReadonlyMap<string, string>> }>;

/**
 * `ledger` with every parked ticket that left its chain marked so: one on the board at once, one ended in the tracker when it was last asked longer ago than {@link ENDED_CHECK_MS}. A failed read changes nothing of what it was asked for.
 * @param reads the ledger, the board's keys and the tracker
 */
export async function retired(reads: RetireReads): Promise<FilingLedger> {
  const { ledger, onBoard, now } = reads;
  const gone = Object.keys(ledger.descent ?? {}).filter((key) => onBoard.has(key));
  const asked = waitingIn(ledger, onBoard).map(([key]) => key);
  const due = asked.length > 0 && now - (ledger.descentCheckedAt ?? 0) >= ENDED_CHECK_MS;
  const types = due ? await reads.stateTypes?.(asked).catch(() => undefined) : undefined;
  if (types !== undefined) gone.push(...asked.filter((key) => ENDED.has(types.get(key) ?? "")));
  const marked = gone.filter((key) => ledger.descent![key].parked && ledger.descent![key].left !== true);
  const descent = marked.reduce((each, key) => ({ ...each, [key]: { ...each[key], left: true as const } }), ledger.descent ?? {});
  return { ...ledger, ...(marked.length > 0 ? { descent } : {}), ...(types === undefined ? {} : { descentCheckedAt: now }) };
}

/**
 * The tickets the board never queues by itself. THROWS when the ledger cannot be read.
 * @param stateDir the board's state directory
 */
export const parkedKeys = (stateDir: string): ReadonlySet<string> => new Set(Object.entries(loadLedger(stateDir).descent ?? {}).filter(([, { parked }]) => parked).map(([key]) => key));

/** A queued run as far as telling a finding reads it. */
type Queued = Readonly<{ ticket: Readonly<{ key: string; title: string; description: string }> }>;

/**
 * The tickets that, queued by the board, start after every ticket with a priority: every filed finding that does not keep today's way. A finding filed before its line was recorded is told by its description. THROWS when the ledger
 * cannot be read.
 * @param stateDir the board's state directory
 * @param entries the queued runs
 */
export function findingKeys(stateDir: string, entries: readonly Queued[]): ReadonlySet<string> {
  const descent = loadLedger(stateDir).descent ?? {};
  const recorded = Object.entries(descent).filter(([, { exempt }]) => exempt !== true).map(([key]) => key);
  const unrecorded = entries.filter(({ ticket }) => !(ticket.key in descent) && parentIn(ticket.description) !== null && !isExempt({ ...ticket, escalation: null }));
  return new Set([...recorded, ...unrecorded.map(({ ticket }) => ticket.key)]);
}
