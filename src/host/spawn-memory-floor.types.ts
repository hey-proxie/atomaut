/** Reads the text of a meminfo file from its path. */
export type MeminfoReader = (path: string) => string;

/** Writes one warning line about the memory reading. */
export type WarnLine = (line: string) => void;

/** The seams of the memory gate: how the file is read, which path it is read from, the floor, and where warnings go. */
export type SpawnMemoryGateOptions = { read?: MeminfoReader; path?: string; floorKb?: number; warn?: WarnLine };

/** The gate `wake.ts` asks before it starts a process: the refusal to quote, or `null` to go ahead. */
export type MemoryGate = () => string | null;

/** The reading of `MemAvailable` in kB, or the reason there is none. */
export type MemoryReading = { availableKb: number; } | { unavailable: string; };

/** The seams of reading the memory reading: how the file is read, and which path it is read from. */
export type ReadMemAvailableOptions = { read?: MeminfoReader; path?: string; };

/** The text of a meminfo file as read, or the reason it could not be. */
export type MeminfoRead = { text: string; } | { unavailable: string; };

/** What a meminfo file is read with: the reader and the path it reads. */
export type MeminfoLookup = { read: MeminfoReader; path: string; };

/** A reading and the floor it is checked against, both in kB. */
export type MemoryHoldCheck = { availableKb: number; floorKb: number; };

/** The order a test's claim is made for: the cause it is keyed by. */
export type ClaimOrder = { causeKey: string };
