import type { Subject } from "../tracker.types.ts";

/** A scratch use of a directory the check makes and then removes. */
export type ScratchUse = (directory: string) => Promise<void>;

/** A check of a tracker, run with the subject it is given. */
export type SubjectCheck = (subject: Subject) => unknown;
