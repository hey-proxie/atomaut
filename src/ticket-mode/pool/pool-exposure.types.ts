import type { ServeCheck } from "../../install/service.ts";
import type { Run } from "../../install/service/index.types.ts";
/** What the pool last read of its serves: when, and each service's check. Kept in memory: an instance that starts checks at once. */
export type ExposureState = { at: number | null; checks: readonly ServeCheck[]; said: Map<string, string> };

/** A test body: it runs, and is waited for. */
export type AsyncBody = () => Promise<void>;

/** Reads the serves the machine has: the checks, or a refusal to read them. */
export type ServeCheckRead = () => Promise<readonly ServeCheck[] | null>;

/** What a serve check is made of: the runner of its calls, the check over that runner, the wait for the board's signal to be taken, and whether the board is stopping. A test gives its own. */
export type ServeCheckSeams = Readonly<{ run: Run; check: (run: Run) => Promise<readonly ServeCheck[]>; settle: () => Promise<unknown>; isStopping: () => boolean }>;

/** A runner that notes whether a signal ended any call made through it. */
export type NotedRun = Readonly<{ run: Run; wasCut: () => boolean }>;
