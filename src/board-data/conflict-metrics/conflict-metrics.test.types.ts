import type { FakeRowPull } from "../../plugins/fakes/code-host-rows.ts";

/** A pull request as the world holds it: `merged` with its `mergedAt`, closed without merging (`closedAt` alone), or open. */
export type Seed = Partial<FakeRowPull> & { number: number; createdAt: string };
