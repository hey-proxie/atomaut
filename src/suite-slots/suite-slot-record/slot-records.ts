/**
 * What a record in the slot directory says: the lock file of a slot, and the record of a run that waits for one.
 */
import type { Holder, Waiting } from "../suite-slot-record.types.ts";
import { WAITING_PREFIX } from "./slot-folder.ts";

/** The waiter that the record `name`, holding `text`, says: none for a record that does not read. */
export function waitingOf(name: string, text: string): Waiting[] {
  const pid = Number(name.slice(WAITING_PREFIX.length));
  const [began, startTime, ...label] = text.replace(/\n$/, "").split("\t");
  return startTime !== undefined && Number.isSafeInteger(pid) && Number.isFinite(Number(began)) ? [{ pid, began: Number(began), startTime, label: label.join("\t") }] : [];
}

/** The holder of `slot` that its lock file, holding `record`, says. PURE. */
export function holderOf(slot: number, record: string): Holder {
  const [pid, since, ...label] = record.trim().split("\t");
  return { slot, pid: pid ? Number(pid) : null, since: since ? Number(since) : null, label: label.join("\t") };
}
