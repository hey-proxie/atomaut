/**
 * The tracker's milestones, the one the release is cut from, and the days left to its date.
 */

import { presentFields } from "../lib/received.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { gh } from "./checkout-commands.ts";
import type { Milestone } from "./milestones.types.ts";
import { HOURS_MS } from "./recorded-entries.ts";

export const MILESTONE = "v0.1.0 — first publish";

export const listedMilestones = () => rows().allMilestonesOf({ repo: REPO, run: gh }).map((answered: unknown) => presentFields<Milestone>(answered));

export function milestone(): Milestone | null {
  const all = listedMilestones();
  return all.find((m) => m.title === MILESTONE) ?? null;
}

export function daysUntil(iso: string) {
  return Math.ceil((Date.parse(iso) - Date.now()) / (24 * HOURS_MS));
}
