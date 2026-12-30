import type { ServeCheck } from "../../install/service.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
/** What the pool last read of its serves: when, and each service's check. Kept in memory: an instance that starts checks at once. */
export type ExposureState = { at: number | null; checks: readonly ServeCheck[]; said: Map<string, string> };

/** A test body: it runs, and is waited for. */
export type AsyncBody = () => Promise<void>;

/** Reads the serves the machine has: the checks, or a refusal to read them. */
export type ServeCheckRead = () => Promise<readonly ServeCheck[] | null>;

/** What a serve check is made of: the child that makes it, the wait for the board's signal to be taken, and whether the board is stopping. A test gives its own. */
export type ServeCheckSeams = Readonly<{ ask: () => Promise<ExecResult>; settle: () => Promise<unknown>; isStopping: () => boolean }>;
