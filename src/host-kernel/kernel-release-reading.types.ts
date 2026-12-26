/** The running kernel's release and the newest installed one of its flavour, with why a reading is not whole when it is not. */
export type KernelReading = { state: "newer" | "current" | "not-read", running?: string, installed?: string, why?: string };

/** Reads the running release (`uname -r`). */
export type ReadRelease = () => string;

/** Lists the names in `/boot`. */
export type ListBootEntries = () => string[];

/** The running release as read, or the reason it could not be read. */
export type ReleaseRead = { release: string } | { unread: string };

/** The names in `/boot` as listed, or the reason they could not be listed. */
export type BootEntriesRead = { names: string[] } | { unread: string };

/** A release name split into its version numbers and its flavour. */
export type ParsedRelease = { nums: number[]; flavour: string; };
