/** The record of the last reboot this module made: when, from which kernel to which, the row it came from and when it was read back. */
export type RebootRecord = { at: number, from: string, to: string, row?: number, readBackAt?: number };

/** Reads and writes the reboot record; a write of null removes it. */
export type RecordStore = { read: () => RebootRecord | null, write: (record: RebootRecord | null) => void };
