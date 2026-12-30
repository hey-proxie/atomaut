/** The folders no run uses are removed, and what the run saw is written to the status file. */

import type { LandedFacts, StatusFacts } from "../../update.types.ts";
import type { Channel, UpdateDependencies } from "../index.types.ts";

/**
 * The status file, and the folders no run uses any more. A queue that cannot be read prunes nothing.
 * A run's hooks name the version folder it started on, so no hook changes under a live run (a brief's commands go through `current`), and a folder is pruned only once no run that still has a workspace names it.
 * @param dependencies what prunes the folders and writes the status
 * @param channel `release` or `main`
 * @param facts the release the status file reports, and the version the install is at
 * @param facts.latest the newest release the status file reports
 * @param facts.installed the version the install is at
 */
export function finish(dependencies: UpdateDependencies, channel: Channel, { latest, installed }: LandedFacts): void {
  const inUse = dependencies.inUse();
  if (inUse !== null) {
    const removed = dependencies.prune(inUse);
    if (removed.length > 0) dependencies.out.log(`atomaut update: removed ${removed.join(", ")}, which no run uses`);
  }
  recordStatus(dependencies, channel, { latest, installed: installed ?? latest });
}

/**
 * Writes what this run saw: the install, and the newest release that is released. `doctor` reads it, so an unreleased tag is never a version to be behind.
 * @param dependencies what reads the tag's date and writes the status
 * @param channel `release` or `main`
 * @param facts the newest release and the version the install is at
 * @param facts.latest the newest release that is released
 * @param facts.installed the version the install is at
 */
export function recordStatus(dependencies: UpdateDependencies, channel: Channel, { latest, installed }: StatusFacts): void {
  const date = (ref: string): string => {
    try {
      return dependencies.git(["log", "-1", "--format=%cI", ref]).trim();
    } catch {
      return new Date(dependencies.now()).toISOString();
    }
  };
  dependencies.status.write({ checkedAt: new Date(dependencies.now()).toISOString(), channel, installed, latest, latestSince: date(channel === "main" ? "refs/heads/main" : `refs/tags/${latest}`) });
}
