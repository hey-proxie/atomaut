// @ts-check
/**
 * Whether the tracker's issue limit holds a released filing back, ranked as the filing pass files them (HEY-293).
 */
import { loadSignals } from "../../board-signals/store.ts";
import { filingRoom, reserveOf } from "../../tracker-upkeep/filing-room.ts";
import type { TrackerUpkeep } from "../../tracker-upkeep/index.types.ts";
import { inDrainOrder } from "../drain-order.ts";
import { groupHeld, isNeverDrained } from "../held/held.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { releasedIds } from "../held/marks.ts";
import type { FilingMarks } from "../held/marks.types.ts";
import { loadLedger } from "../ledger.ts";
import type { FilingsBoard, LimitHold } from "../route.types.ts";
import { readAll } from "./held-read.ts";

/**
 * Whether the tracker's issue limit holds the released filing `id` back, by the marks as they are now (HEY-293): the released filings that still wait are ranked as the pass files them, and those past the room left under the limit
 * stay held. Answers, for an id, why it stays held, or null when there is room for it.
 * @param board the board's state and clock
 * @param upkeep the upkeep's record, read before the marks were saved so that one that cannot be read refuses the action whole
 */
export function limitHoldOf(board: FilingsBoard, upkeep: TrackerUpkeep): LimitHold {
  const room = filingRoom(upkeep);
  if (room === null) return () => null;
  const past = new Set(releasedInOrder(board).slice(room).flat());
  return (id) => (past.has(id) ? limitWords(upkeep) : null);
}

/**
 * The ids of each group of filings that waits and that a person released, in the order the pass files them.
 * @param board the board's state and clock
 */
function releasedInOrder(board: FilingsBoard): string[][] {
  const { entries, marks } = readAll(board.stateDir);
  const released = releasedIds(marks);
  const groups = groupHeld(waitingAsOneClass(board.stateDir, entries, marks)).filter(({ members }) => members.some(({ id }) => released.has(id)));
  const drainable = groups.map(({ members, severity, since }) => ({ ids: members.map(({ id }) => id), released: true, severity, since: since ?? board.now() }));
  return inDrainOrder(drainable).map(({ ids }) => ids);
}

/**
 * The `entries` the pass would still file, grouped as it groups them: whatever held them, they are one class. What waits is what the last pass holds, since the held file also keeps marked filings that were filed or are gone.
 * @param stateDirectory the board's state directory
 * @param entries the held file's filings
 * @param marks the person's marks
 */
function waitingAsOneClass(stateDirectory: string, entries: readonly HeldEntry[], marks: FilingMarks): HeldEntry[] {
  const released = releasedIds(marks);
  const { filed } = loadLedger(stateDirectory);
  const holding = new Set(loadSignals(stateDirectory).flatMap(({ kind, target }) => (kind === "filing-held" ? [target] : [])));
  const isDecided = (id: string): boolean => Object.hasOwn(marks.dismissed, id) || Object.hasOwn(marks.merged, id) || Object.hasOwn(filed, id);
  const isForPerson = ({ id, why }: HeldEntry): boolean => why === "moved" || ((why === "escalation" || isNeverDrained(why)) && !released.has(id));
  return entries.filter((entry) => holding.has(entry.id) && !isDecided(entry.id) && !isForPerson(entry)).map((entry) => ({ ...entry, why: "cap", escalation: null }));
}

/**
 * The numbers of the tracker's limit, or that it refused a ticket. PURE.
 * @param upkeep the upkeep's record of a tracker whose limit holds filings
 */
function limitWords(upkeep: TrackerUpkeep): string {
  const { active, limit, refused } = upkeep;
  if (refused !== undefined || limit === null) return "the tracker refused a new ticket";
  return `${active} of ${limit}, the last ${reserveOf(limit)} kept for people`;
}
