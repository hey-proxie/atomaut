import type { Reserve } from "./index.types.ts";

/** The tokens and memory a host has free, or a lease may take of it. */
export type TokensAndMemory = Readonly<{ tokens: number; memory: number }>;

/** What a caller can be given of a host: its `cores`, and the `reserve` kept from every lease. */
export type Cores = Readonly<{ cores: number; reserve: Reserve }>;
