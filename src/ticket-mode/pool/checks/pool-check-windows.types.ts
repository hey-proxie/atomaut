import type { RunEvent } from "../../queue/run-log.ts";

/** What a test world is set up with: the merged runs it holds. */
export type WorldOptions = { merged?: Record<string, readonly RunEvent[]> };

/** A test body: it runs, and is waited for. */
export type AsyncBody = () => Promise<void>;
