import type { readTrunkRed } from "../../trunk/trunk-red.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** The facts of a red `main` that `trunkRedOrders` turns into an order. */
export type TrunkRedFacts = NonNullable<ReturnType<typeof readTrunkRed>>;

/** The answer `routeWithFallback` gives when nobody can take an order. */
export type RoutingRefusal = { refusal: string };

/** The part of an order that names what it is about. */
export type CausedOrder = { cause: string };

/** The fake code host's world, as the tests of the red-trunk reads use it. */
export type FakeWorld = ReturnType<typeof createFakeCodeHost>["rowsWorld"];

/** The answers the fake code host gives for one reading of the primary's trunk, and the reads it refuses. */
export type FakeGhState = {
  runs: { workflow_runs: { id: number; head_sha: string; [field: string]: unknown }[] };
  jobs?: { jobs: { id: number; name: string; conclusion: string }[] };
  annotations?: unknown[];
  log?: string;
  pulls?: { number: number; title: string; labels: { name: string }[] }[];
  refuse?: "runs" | "side-reads";
};

/** What `seedRunFacts` writes into the fake code host for one run. */
export type RunFactsSeed = { ci: FakeWorld["ci"]; tail: FakeWorld["tail"]; run: FakeGhState["runs"]["workflow_runs"][number]; state: FakeGhState; refusal: Error };
