import type { Scope as TickScope } from "../../events/event-queue.ts";

/** The event queue, the memory and the pacing flag of one webhook tick the tests run. */
export type WebhookTickOptions = { named: TickScope[]; memory: Record<string, number>; on?: boolean };

/** A test body that runs with a scratch directory, given the directory's path. */
export type ScratchRun = (directory: string) => void;

/** A test body that runs while the tick-scopes environment variable names a file. */
export type TickScopesBody = () => void;
