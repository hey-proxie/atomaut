import type { Family, Authorities } from "./index.types.ts";

/** How long ago a path was last written, and the window it is young within, both in milliseconds. */
export type ColdnessTiming = { ageMs: number; window: number; };

/** The entry, the temp root it sits under, its family, and what each authority read. */
export type OwnerRequest = { path: string; temporaryRoot: string; family: Family; authorities: Authorities; };
