import type { OutsideArmPr } from "../../../src/pulls/auto-arm-sweep-program.ts";

/** The fields of the pull request view a case sets on the GitHub side. */
export type View = { labels: string[]; body: string; state: string; author: string };

/**
 * What one case sets on the GitHub side. The view can drift from the list: `arm-pr` reads a fact the list did not show.
 */
export type World = {
  repo?: string;
  list?: Partial<OutsideArmPr>;
  view?: Partial<View>;
  timeline?: unknown;
  blockedBy?: { number: number; state: string }[];
  files?: string[];
  tip?: string;
  legRed?: boolean;
};
