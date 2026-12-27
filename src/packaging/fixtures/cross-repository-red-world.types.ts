import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** How a cross-repo leg ended, or that the commit has no such check run. */
export type LegConclusion = "success" | "failure" | "cancelled" | "skipped" | "no check run";

/**
 * `prLeg` is the PR head's leg conclusion, `no check run` when the head has no cross-repo check run; `trunkLeg` is the same for the newest trunk run.
 * `totalCount` is how many check runs exist, for when a page was not read.
 */
export type LabOptions = {
  prLeg?: LegConclusion;
  prLog?: string | Error;
  trunkLeg?: LegConclusion;
  trunkLog?: string | Error;
  comments?: string[];
  body?: string;
  totalCount?: number;
  seat?: { armed: boolean; queued: boolean; merged: boolean };
  /** Operations that throw `HTTP 502` when asked: by name. */
  refuse?: string[];
};

/** The rows part of the fake code host's world. */
export type RowsWorld = ReturnType<typeof createFakeCodeHost>["rowsWorld"];

/** The check-run seed of one lab world: each leg's conclusion and log, and how many check runs exist. */
export type CiSeed = { prLeg: string | null; prLog: string | Error; trunkLeg: string | null; trunkLog: string | Error; totalCount: number | undefined };
