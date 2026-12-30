/** The shapes of the followed tracker. */

import type { Blocker } from "../../../../plugins/contracts/tracker-records.types.ts";

/** What the followed fixture holds: texts, files, detached files, questions asked and blockers. */
export type FollowedState = {
  text: Map<string, { description: string; updatedAt: string }>;
  files: Map<string, Map<string, string>>;
  detached: { key: string; titles: string[] }[];
  asked: string[][];
  blocked: Map<string, Blocker[]>;
};

/** A description an attached plan is given, with any extra files it carries. */
export type AttachedDescription = { description: string; extra?: Record<string, string> };
