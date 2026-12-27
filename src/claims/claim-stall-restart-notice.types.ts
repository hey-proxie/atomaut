import type { ClaimFacts, Reading } from "../claim-stall/stall-causes-and-claim-readings.ts";

/** The options of a restart-notice test's reading: its facts' overrides and its reading. */
export type SeenOptions = { over?: Partial<ClaimFacts>; reading?: Reading };
