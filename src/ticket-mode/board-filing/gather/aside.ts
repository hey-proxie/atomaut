// @ts-check
/**
 * Settling a finding the daily cap does not govern: a finding in an escalation item's area is held for a person before any other rule, then one that a rule of `tickets.filing.gather` matches is held as gathered (HEY-609), then one that names no rule and was seen on one page or in one reading only (HEY-523), one about another board's repository goes to that board once every run is read (`elsewhere.ts`) or is held, one that names a ticket is related to that ticket, and one
 * whose step has happened is dropped.
 */
import type { Single } from "../agent-filing/found.types.ts";
import type { Read } from "../gather.types.ts";
import type { HeldMeta } from "../held/held.types.ts";
import { whyWords } from "../held/held-words.ts";
import type { PassState } from "../pass-state.ts";
import { placeField, severityField } from "../pending.ts";
import type { PendingFinding, PendingRequest } from "../pending.types.ts";
import { relateOrRetry } from "../settle-group/relating.ts";
import { didDropIfHappened } from "./gather-reads.ts";
import { didGather } from "./gather-rules.ts";
import { didSettleElsewhere } from "./settle-elsewhere.ts";

/**
 * Settle the finding `read` when the cap does not govern it, answering whether it did. The escalation rule comes before every other.
 * @param state the pass
 * @param read the finding
 */
export async function didSettleAside(state: PassState, read: Read): Promise<boolean> {
  const { found, finding } = read;
  if (found.escalation !== null && !finding.released) return didHoldEscalated(state, finding, found.escalation);
  if (await didGather(state, read)) return true;
  if (found.single !== undefined && found.existing === null && !finding.released) return didSettleSingle(state, read, found.single);
  return (await didSettleElsewhere(state, read)) || didSettleOwn(state, read);
}

/**
 * Settle the finding `read`, which is this board's, when the cap does not govern it, answering whether it did.
 * @param state the pass
 * @param read the finding
 */
async function didSettleOwn(state: PassState, read: Read): Promise<boolean> {
  const { found, finding } = read;
  if (state.isResting(finding.id)) return didHoldResting(state, finding);
  if (found.existing !== null) {
    await relateOrRetry(state, finding, found.existing);
    return true;
  }
  return !finding.released && didDropIfHappened(state, read);
}

/**
 * Hold `finding`, which is in an escalation item's area, for a person.
 * @param state the pass
 * @param finding what the pass would file
 * @param escalation the item's id
 */
function didHoldEscalated(state: PassState, finding: PendingFinding, escalation: string): true {
  const { id, title, runKey, since, severity, filing } = finding;
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it; or remove the finding from found-on-path.json in the run's folder";
  const meta: HeldMeta = { title, runKey, why: "escalation", escalation, ...severityField(severity), ...placeField(filing) };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}" in the escalation list's ${escalation} area: a person decides`, act }, meta);
  return true;
}

/**
 * Settle the finding `read`, which names no rule and was seen once, on a `single` page or reading: dropped once the step it asks for has happened, else held for a person. Always true.
 * @param state the pass
 * @param read the finding
 * @param single what it was seen on
 */
async function didSettleSingle(state: PassState, read: Read, single: Single): Promise<true> {
  if (await didDropIfHappened(state, read)) return true;
  const { id, title, runKey, since, severity, filing } = read.finding;
  const why = `one-${single}` as const;
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it";
  const meta: HeldMeta = { title, runKey, why, escalation: null, ...severityField(severity), ...placeField(filing) };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}": ${whyWords(why, null)}`, act }, meta);
  return true;
}

/**
 * Hold `filing`, which the pass leaves alone for a while after a try that failed.
 * @param state the pass
 * @param filing the finding or request
 */
function didHoldResting(state: PassState, filing: PendingFinding | PendingRequest): true {
  const { id, title, runKey, since, severity } = filing;
  state.holdForRetry({ id, title, runKey, since, reason: `not filed at the last try, and tried again within 30 min: ${title} (from ${runKey})`, ...severityField(severity), ...(filing.kind === "finding" && placeField(filing.filing)) });
  return true;
}
