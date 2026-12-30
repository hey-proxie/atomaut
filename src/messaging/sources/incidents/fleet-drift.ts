/** The incident of a box off the pins manifest. */
import { instant, span } from "../stall.ts";
import type { FleetDriftDifference, FleetDriftReading, FreshnessCheck } from "./fleet-drift.types.ts";
import type { DEFAULT_INCIDENT_CONFIG} from "./thresholds.ts";
import { MAX_NAMED, MINUTE_MS } from "./thresholds.ts";

/** A mirror or record this far ahead of the clock is a clock fault or a wrong file, not a fresh reading. */
const CLOCK_SKEW_MS = 10 * MINUTE_MS;

const MANIFEST_UNREADABLE = "the pins manifest could not be read, so no box was compared";

const lostSentence = (boxes: string[]): string =>
  `the previous drift record could not be read, so what ${boxes.join(", ")} last read as is lost and ${boxes.length === 1 ? "it is" : "they are"} not known to be on the manifest`;

/**
 * A box off the pins manifest, as control's hourly drift check recorded it (A11-205). Open while the record lists a difference, says the manifest could not be
 * read, or lost the state of a box that did not answer; resolved when it lists none. **`firstSeenAt` is the record's own start of the run** (it carries across hours while the run lasts), never the time of this
 * look. A mirror, or a record, older than two hours throws: a check that stopped leaves a clean-looking file, which is the false all-clear this module refuses.
 * Nothing answered and nothing differed is no event at all: it neither opens nor clears, because nothing was compared.
 * @param reading the mirror of control's drift record, as read
 * @param now the current time in ms
 * @param config the incident config, for the age limits
 */
export function fleetDriftEvents(reading: FleetDriftReading, now: number, config: typeof DEFAULT_INCIDENT_CONFIG): Record<string, unknown>[] {
  if (reading === null || typeof reading !== "object" || !Array.isArray(reading.differences)) throw new TypeError("the fleet drift reading needs a list of differences");
  assertFresh({ label: "mirror", at: reading.readAt, now, config });
  assertFresh({ label: "record", at: reading.checkedAt, now, config });
  const base = { key: "incident:fleet-drift", kind: "incident", severity: "warning", links: [] };
  const byBox = fieldsByBox(reading.differences);
  if (byBox.size === 0 && !reading.unreadable && reading.carryLost.length === 0) {
    return reading.reachable === 0 ? [] : [{ ...base, firstSeenAt: now, text: clearSentence(reading), resolved: true }];
  }
  if (reading.firstSeenAt === null) throw new TypeError("the fleet drift record lists a failure and no time it began");
  return [{ ...base, firstSeenAt: instant(reading.firstSeenAt, "firstSeenAt"), resolved: false, text: driftSentence(byBox, [reading.unreadable ? MANIFEST_UNREADABLE : "", reading.carryLost.length > 0 ? lostSentence(reading.carryLost) : ""]) }];
}

/**
 * Box to the fields it differs on, in the order the record lists them; a field of a box that did not answer says it is the last read.
 * @param differences the differences the record lists
 */
function fieldsByBox(differences: FleetDriftDifference[]): Map<string, string[]> {
  const byBox = new Map<string, string[]>();
  for (const { box, field, carried } of differences) byBox.set(box, [...(byBox.get(box) ?? []), carried ? `${field}, last read` : field]);
  return byBox;
}

function assertFresh({ label, at, now, config }: FreshnessCheck): void {
  const age = now - instant(at, label);
  if (age > config.fleetDriftMaxAgeMs) throw new RangeError(`the fleet drift ${label} is ${span(age)} old`);
  if (-age > CLOCK_SKEW_MS) throw new RangeError(`the fleet drift ${label} is dated ${span(-age)} in the future`);
}

/**
 * What is wrong, in a sentence: the boxes off the manifest (the first five), then any other faults of the check itself.
 * @param byBox each box off the manifest, to the fields it differs on
 * @param otherFaults the faults of the check itself, empty strings for none
 */
function driftSentence(byBox: Map<string, string[]>, otherFaults: string[]): string {
  const boxes = [...byBox].slice(0, MAX_NAMED).map(([box, fields]) => `${box} (${fields.join(", ")})`).join(", ");
  const more = byBox.size > MAX_NAMED ? ` and ${byBox.size - MAX_NAMED} more` : "";
  const named = byBox.size === 0 ? "" : `${byBox.size} box${byBox.size === 1 ? "" : "es"} off the pins manifest: ${boxes}${more}`;
  return `The fleet is not on its pins manifest: ${[named, ...otherFaults].filter(Boolean).join("; ")}.`;
}

/**
 * What a clear claims is what was read: the boxes that answered, and how many did not.
 * @param reading the drift reading being cleared
 * @param reading.reachable how many boxes answered
 * @param reading.total how many boxes the check covers
 */
function clearSentence({ reachable, total }: FleetDriftReading): string {
  const notRead = total - reachable;
  return `Every fleet box that answered (${reachable} of ${total}) reads as the pins manifest again${notRead > 0 ? `; ${notRead} not read (no answer)` : ""}.`;
}
