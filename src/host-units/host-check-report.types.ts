import type { readdirSync } from "node:fs";

/** The reader of a units directory's names, `readdirSync` by default. */
export type ReadDirectoryOption = { read?: typeof readdirSync };

/** The checkout a units directory belongs to, and its HEAD (or the reason there is none). */
export type CheckoutReading = { checkout: string; head: string };
