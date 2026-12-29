import type { GhRun } from "../../board-data/checkout-commands.types.ts";

/** The absence of a summary: the edition's day, and whether this is the 07:15 reminder rather than the 07:45 check. */
export type AbsenceNotice = { day: string; reminder: boolean; };

/** What posting the absence comment is made with: the day, the issue, whether it is the reminder, and the gh call. */
export type AbsencePosting = { day: string; issue: string; reminder: boolean; run?: GhRun; };
