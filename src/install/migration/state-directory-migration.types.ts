import type { Warn } from "./index.types.ts";

/** The seams of the state-directory move: the home to move under, the host file to gate on, and where warnings go. */
export type StateMigrationSeams = { home: string, hostPath: string, warn: Warn };

/** The home and the host file that decide which state directories the rename moves on this host. */
export type StateFolderSeams = { home: string, hostPath: string };
