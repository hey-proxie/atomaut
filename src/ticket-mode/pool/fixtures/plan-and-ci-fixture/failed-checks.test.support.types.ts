/** The shapes of the failed checks' world. */

import type { World } from "../run-setup-fixture.types.ts";

/** A world with the reruns the code host was asked for, and the log reads it made. */
export type WithCi = World & { reruns: string[][]; logReads: number[] };

/** A code host whose branch updates were asked for, each with the head it was asked to hold. */
export type BranchUpdatesAsked = { host: { branchUpdates: { asked: { url: string; expectedHead: string }[] } } };
