import type { TicketSettings } from "../../settings/index.types.ts";

/** Where on this host a check's evidence may lie: the settings that place a ticket's folder, worktrees and clones. */
export type EvidenceSettings = Pick<TicketSettings, "stateDir" | "worktreeRoot" | "clones">;
