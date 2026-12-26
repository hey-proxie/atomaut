import type { workAtRisk } from "../../claim-stall/stall-causes-and-claim-readings.ts";

/** What the release comment is told about the release: whether the worktree is kept, its work, its branch on origin, and whether `ready` was restored. */
export type ReleasePlan = {
  keep: boolean;
  work: ReturnType<typeof workAtRisk>;
  onOrigin: boolean;
  restored?: boolean;
};
