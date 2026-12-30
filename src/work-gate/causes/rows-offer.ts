import type { RawWaitRow } from "../../holds/wait-condition.types.ts";
import { thrownFields } from "../../lib/thrown.ts";
import { newestLabeller } from "../cause-parts/emergency-priority-reading.ts";
import type { GhRun } from "../index.types.ts";
import { defaultGhRun } from "../reads/read-memo-and-exit/gh-runs.ts";
import type { ChairmanIgnored, ChairmanLabeller, ChairmanReading } from "../rows-offer.types.ts";
import { CHAIRMAN_LOGINS, CHAIRMAN_PRIORITY_LABEL, labelsOf } from "../vocabulary.ts";

export { EMERGENCY_PRIORITY_LABEL, EMERGENCY_PRIORITY_OFF, EMERGENCY_SETTER_LOGINS, ORG_BLOCKING_INCIDENT_KEYS, parseEmergencyPriorityOption, readEmergencyPriority, readEmergencyPriorityOption } from "../cause-parts/emergency-priority-reading.ts";
export type { EmergencyHonoured, EmergencyIgnored, EmergencyPriorityOption, EmergencyReading } from "../cause-parts/emergency-priority-reading.types.ts";
export { productRegionsOf, rowKind } from "../cause-parts/product-share-floor.ts";

/**
 * WHO PUT `priority:chairman` ON EACH ROW THAT CARRIES IT, read from the tracker's own history and not from the label (#4524). The newest `labeled` event decides:
 * a label taken off and put on again is a new ask, as `needs:chairman` is. Added by a login in `CHAIRMAN_LOGINS` the row is the chairman's; by anyone else it is
 * IGNORED -- said on stderr and returned for `decide` to report to `ceo`, never offered ahead of other work. A history that cannot be read FAILS CLOSED (the row is
 * not the chairman's this tick) and is said, which costs one tick on a genuine label and cannot be forged by an outage.
 * @param rows the Ready rows
 * @param run runs a tracker command and returns its text
 */
export function readChairmanPriority(rows: RawWaitRow[], run: GhRun = defaultGhRun): ChairmanReading {
  const chairmanRows = new Set<number>();
  const ignored: ChairmanIgnored[] = [];
  const unread: number[] = [];
  for (const row of rows) {
    if (labelsOf(row).includes(CHAIRMAN_PRIORITY_LABEL)) recordChairmanRow(Number(row.number), run, { chairmanRows, ignored, unread });
  }
  for (const { number, actor } of ignored) {
    process.stderr.write(`chairman-priority: IGNORED the \`${CHAIRMAN_PRIORITY_LABEL}\` on #${number}: ${actor === null ? "no event shows who added it" : `${actor} added it, and only ${CHAIRMAN_LOGINS.join(", ")} counts`}\n`);
  }
  return { chairmanRows, ignored, unread };
}

function recordChairmanRow(number: number, run: GhRun, { chairmanRows, ignored, unread }: ChairmanReading): void {
  const reading = chairmanLabelOrUnread(number, run);
  if (reading === null) unread.push(number);
  else if (reading.actor !== null && CHAIRMAN_LOGINS.includes(reading.actor)) chairmanRows.add(number);
  else ignored.push({ number, actor: reading.actor });
}

function chairmanLabelOrUnread(number: number, run: GhRun): ChairmanLabeller | null {
  try {
    return { actor: newestLabeller(number, run) };
  } catch (error) {
    process.stderr.write(`chairman-priority: could not read the history of #${number} (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}); its \`${CHAIRMAN_PRIORITY_LABEL}\` is NOT honoured this tick\n`);
    return null;
  }
}

/** #1456: the machinery flag that switched the refused chairman row's ledger. A11-499 removed the order it switched (only the retired row-mode tick reached it); the name stays because `FLAG_REGISTRY` and the switch ledger still list it. */
export const CHAIRMAN_REFUSAL_FLAG = "chairman.refusedOnce";
