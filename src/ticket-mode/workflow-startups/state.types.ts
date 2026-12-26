import type { StuckWorkflow } from "./detect.types.ts";

/** The workflows found stuck, by repository (`owner/name`). */
export type StartupsRecord = Readonly<Record<string, readonly StuckWorkflow[]>>;
