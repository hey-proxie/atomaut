import type { DirectoryStream } from "../legacy-temporary.types.ts";

/** The user, filesystem and clock a legacy entry is judged by. */
export type LegacyJudge = Readonly<{ uid: number; dev: number; now: number }>;

/** A directory stream checked for activity under its own path, at the pass's clock. */
export type IdleCheck = { stream: DirectoryStream; path: string; now: number };
