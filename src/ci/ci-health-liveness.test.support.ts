/** The week of the CI-health tests: its slot, its runs, its comment, and the verdict read over them. */
import { ciHealthLiveness } from "./ci-health-liveness/verdict.ts";

export const MONDAY_SLOT = { minute: 43, hour: 6, weekday: 1 };
export const SLOT_AT = "2026-10-05T06:43:00.000Z";
export const GRACE_ENDS = "2026-10-05T12:43:00.000Z";
export const HEADING = "## CI health, week of 2026-09-28";
export const SCHEDULE_RUN = { id: 37_200_000_001, event: "schedule", created_at: "2026-10-05T07:10:12Z", conclusion: "success" };
export const DISPATCH_RUN = { id: 37_124_395_988, event: "workflow_dispatch", created_at: "2026-10-03T12:54:25Z", conclusion: "success" };
export const COMMENT = `${HEADING}\n\nWindow: runs of \`ci.yml\` created from 2026-09-28T00:00:00Z to 2026-10-05T00:00:00Z`;
export const AFTER_GRACE = new Date("2026-10-05T14:00:00Z");

export const read = (over: Partial<Parameters<typeof ciHealthLiveness>[0]>) => ciHealthLiveness({ now: AFTER_GRACE, slot: MONDAY_SLOT, runs: [], comments: [], workflowState: "active", ...over });
