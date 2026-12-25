import type { HostMode } from "../host/host-config.ts";

/** What the mode is read from: the environment (for the state and herdr directories) and the one question asked of the disk. A test gives both. */
export type HostModeSeams = { env?: NodeJS.ProcessEnv; stat?: PathStat };

/** The mode of `host` and the words that say how it is known. */
export type HostModeReading = Readonly<{ mode: HostMode; why: string }>;

/** Asks the disk about a path, as `statSync` does: it throws when nothing is there. */
export type PathStat = (path: string) => unknown;
