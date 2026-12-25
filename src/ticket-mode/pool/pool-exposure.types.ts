import type { ServeCheck } from "../../install/service.ts";
/** What the pool last read of its serves: when, and each service's check. Kept in memory: an instance that starts checks at once. */
export type ExposureState = { at: number | null; checks: readonly ServeCheck[]; said: Map<string, string> };

/** A test body: it runs, and is waited for. */
export type AsyncBody = () => Promise<void>;

/** Reads the serves the machine has: the checks, or a refusal to read them. */
export type ServeCheckRead = () => Promise<readonly ServeCheck[]>;
