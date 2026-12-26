import type { OutsideArmPr } from "../../pulls/auto-arm-sweep-program.ts";
import type { Lane } from "../../ownership/lane-ownership.ts";
import type { FakeRowPull } from "../../plugins/fakes/code-host-rows.ts";

/**
 * The policy list the pass reads is what the caller's list shows, so a fact `arm-pr` reads that the list did not show is drift.
 */
export type World = {
  list?: Partial<OutsideArmPr>;
  pull?: Partial<FakeRowPull>;
  blockedBy?: number[];
  files?: string[];
  merged?: boolean;
};

/** One case's scenario: the world it sets, and the lanes the authorship read checks (empty unless the case brings its own). */
export type DriveScenario = World & { lanes?: Lane[] };
