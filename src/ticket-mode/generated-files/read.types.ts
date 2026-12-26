import type { Generated } from "./declared.types.ts";

/** What the board kept of one repository: when it was last asked for (moved back after a read that failed, so it is read again sooner), and the files the declaration named (none when it could not be read). */
export type Kept = Readonly<{ at: number; files: readonly Generated[] }>;

/** Says whether something has happened by the time it is asked. */
export type Condition = () => boolean;
