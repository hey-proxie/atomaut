import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { AdopterDeclaration } from "../title-kind-and-label-refusals.types.ts";
import type { openMilestones } from "../title-kind-and-label-refusals/release-declaration.ts";
import type { primaryMilestoneTitles } from "./filing-refusals.ts";

/** The tracker, declaration and reads `primaryMilestoneRefusal` judges a row with. */
export type PrimaryMilestoneReads = {
  tracker: Tracker; declaration: AdopterDeclaration; primaryMilestones: typeof primaryMilestoneTitles; run: typeof defaultRun;
};

/** The options of `primaryMilestoneTitles`: the `gh` call, and the repository whose milestones are read (the home one by default). */
export type PrimaryMilestoneTitlesOptions = {
  run?: typeof defaultRun; repo?: string;
};

/** The reads `undeclaredReleaseRefusal` makes: the `gh` call and the reader of the open milestones. */
export type UndeclaredReleaseReads = {
  run: typeof defaultRun; milestones: typeof openMilestones;
};

/** The lane labels of a row, or the message that refuses it. */
export type LaneLabelsResult = { ok: true; laneLabels: string[]; } | { ok: false; message: string; };

/** A pattern a trim swallowed: why it matched, and whether it is a bullet or a scope disclaimer. */
export type UntrimmedPattern = { reason: string; form: "bullet" | "scope disclaimer"; };

/** A row's declared answer where it disagrees with the routing patterns. */
export type RoutingDisagreement = { declared: "no" | "yes"; routed: boolean; reason: string | null; };
