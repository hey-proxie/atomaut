/** Whether a boot followed a hard crash, and whether that crash was the second inside a week. */
import type { BootReadings, Detection, IncidentRecord } from "../crash-recover.types.ts";

const WEEK_MS = 7 * 24 * 3_600_000;

export const UNCLEAN_MARK = "uncleanly shut down";

const DIAGNOSTIC_TAIL_LINES = 20;

/**
 * A boot is unclean when journald says so OR a pstore record exists that no earlier boot recorded. Both, because the kernel can die before journald
 * writes anything (the 2026-10-11 journal ended mid-tick) and a clean-looking journal after a power cut is exactly the case pstore catches.
 * @param pstoreIds what the boot detection judges: the pstore records, the ones already handled, and the journal's word about the previous boot
 * @param pstoreIds.pstoreIds the entries of `/var/lib/systemd/pstore`
 * @param pstoreIds.seen `seen` -- the pstore records a previous run already handled
 * @param pstoreIds.journalText `journalText` -- the journal's text, searched for the unclean-shutdown mark
 */
export function detectUncleanBoot({ pstoreIds, seen, journalText }: BootReadings): Detection {
  const newPstore = pstoreIds.filter((id) => !seen.has(id)).toSorted(compareCodeUnits);
  const reasons = [
    ...(journalText.includes(UNCLEAN_MARK) ? ["journald: previous boot was uncleanly shut down"] : []),
    ...newPstore.map((id) => `pstore record ${id}`),
  ];
  return { unclean: reasons.length > 0, newPstore, reasons };
}

/**
 * Orders two strings by their UTF-16 code units, which is the order the default sort gives.
 * @param a the first string
 * @param b the second string
 */
const compareCodeUnits = (a: string, b: string) => (a < b ? -1 : Number(a > b));

/**
 * The incident text: the record's last lines, which are the kernel's own last words.
 * @param id the pstore record, with its `recordText`
 * @param id.id the pstore record's id
 * @param id.recordText the record's text
 */
export function incidentBody({ id, recordText }: IncidentRecord): string {
  const tail = recordText.split("\n").filter(Boolean).slice(-DIAGNOSTIC_TAIL_LINES).join("\n");
  return `Hard crash recorded by pstore (${id}). Last lines of the record:\n${tail}`;
}

/**
 * Two hard crashes inside seven days is a hardware-health question, not two incidents.
 * @param atMs the instants of the recorded crashes
 * @param now the instant the check runs at
 */
export function isRepeatCrash(atMs: number[], now: number): boolean {
  return atMs.filter((at) => at >= now - WEEK_MS && at <= now).length >= 2;
}
