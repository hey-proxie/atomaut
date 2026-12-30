import type { OwedParts } from "./owed.types.ts";

/** What leases are resized with: what the cores owed are worked out from, and the `serve` that gives those who wait their turn. */
export type SharesParts = OwedParts & Readonly<{ serve: () => void }>;
