/** The machinery canary's facts for a tick with nothing wrong, for the tests to change one fact at a time. */
import type { CanaryFacts } from "./org-health.types.ts";

/** Nothing refused, nothing unread, and every optional read unread. */
export const QUIET_CANARY_FACTS: CanaryFacts = { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, ownerless: null, authorFallbacks: null,
  ejectedNetwork: null, verdictUndelivered: null, conflictingIdle: null, sessionPrOutside: null, boardTruthOffers: null };
