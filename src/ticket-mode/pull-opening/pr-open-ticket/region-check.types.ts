import type { regionScopeOf } from "../../../pulls/pr-open-region.ts";
import type { GitSync } from "../index.types.ts";
import type { TicketContext } from "../pr-open-ticket.types.ts";

/** What the Region check reads the tree with: `git`, the base the diff is read against, and the root files when listed. */
export type RegionCheckInputs = { git: GitSync; base: string; rootFiles?: Set<string> };

/** The files a diff changed, or why the diff could not be read. */
export type DiffNames = { ok: true; files: string[] } | { ok: false; why: string };

/** What the Region's verdict is made on: the ticket run, its base, the Region's declared files, its scope and the changed files. */
export type RegionVerdictInputs = { ticket: TicketContext; from: string; base: string; declared: string[]; scope: ReturnType<typeof regionScopeOf>; changed: string[] };
