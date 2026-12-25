import type { KeyedCheckoutPaths } from "./acceptance-keyed-checkout-bodies.test.support.types.ts";

/** Builds the row bodies a keyed-checkout case judges, from the checkouts the host names. */
export type KeyedRowBodiesFor = (paths: KeyedCheckoutPaths) => Record<string, string>;

/** The options of one keyed-checkout run: whether the checkout is a git repository, which a host's primary checkout is. */
export type KeyedVerdictsOptions = { git?: boolean };

/** What one keyed-checkout run under a host gave: the verdicts (null when the child printed none), its exit status and its stderr. */
export type KeyedVerdictsRun = { verdicts: Record<string, string | null> | null; status: number | null; stderr: string };
