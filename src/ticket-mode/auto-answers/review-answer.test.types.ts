import type { Pool } from "../pool/pool.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";

/** What a test changes of the run whose reviewer asks: the verdict, the model's reply, the ticket, the settings, and what the reply waits on. */
export type Setup = Readonly<{ body?: string; answer?: string; description?: string; tickets?: Record<string, unknown>; hold?: () => Promise<void> }>;

/** The run a test drives: the stand-off fixture's, over a pool with the fake model, with what the tracker holds and a watch that ends what it starts. */
export type Run = Omit<Awaited<ReturnType<typeof standoffRun>>, "pool"> & Readonly<{ pool: Pool; tracker: ReturnType<typeof createFakeTracker>; prompts: string[]; written: () => Promise<string>; watch: () => Promise<void> }>;

/** What happens to a run while the model is asked. */
export type Change = (run: Run) => Promise<void>;
