import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import type { TreeRoot } from "../../region-paths/tree-root.types.ts";
import type { UnreadRegionItem } from "../../specs/region-paths.types.ts";
import type { Title } from "../../test-titles/read-titles.types.ts";
import type { AfterMergeRun } from "../after-merge/body-part.types.ts";
import type { StepPaths } from "../plan-claims/step-region.types.ts";

/** The kinds of paperwork that can be missing. */
export type MissKind = "region" | "after-merge" | "partial" | "tests-removed" | "acceptance";

/** One thing missing: what it is, and the line or block to add. */
export type Miss = Readonly<{ kind: MissKind; what: string; add: string }>;

/** What was read of a pull request for its paperwork check. */
export type PaperworkFacts = Readonly<{
  body: string;
  /** The head branch, which names the acceptance file. */
  branch: string;
  author: string | undefined;
  /** The clone name of the repository the diff is of. */
  tree: string;
  /** The changed paths, and those among them the head adds. */
  changed: readonly string[];
  added: readonly string[];
  /** The files and folders at the root of the pull request's tree, head and base. */
  root: TreeRoot;
  /** Every file of the head's tree. */
  headFiles: ReadonlySet<string>;
  /** What the run's ticket states, or null for a pull request no run holds, whose Region is its body's own. */
  ticket: TicketFacts | null;
  /** The titles of the test files that differ, on each side. */
  titles: Readonly<{ base: readonly Title[]; head: readonly Title[] }>;
  /** Whether the base has an `.acceptance/` folder, so a pull request owes a file there. */
  owesAcceptance: boolean;
  /** Reads one path of the head's tree. */
  read: (path: string) => string;
}>;

/** The text the ticket and its plans state the Region in, the paths of each of the plans' steps, its After-merge lines with who runs each, and the tracker's two words. */
export type TicketFacts = Readonly<{ regionText: string; stepPaths?: StepPaths; afterMerge: readonly AfterMergeRun[]; keywords: Keywords }>;

/** What a miss of a file outside the Region says beside its name: the step whose paths the Region is (null for the whole ticket's), the escape lines that were ignored, and the Region's items that were not read. */
export type OutsideWords = Readonly<{ step: number | null; ignored: string; unread: readonly UnreadRegionItem[] }>;

/** What the check found: every miss, and what it could not check. */
export type Paperwork = Readonly<{ misses: readonly Miss[]; unchecked: readonly string[] }>;
