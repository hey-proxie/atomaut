// @ts-check

import type { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";

/** The options a waiting run of the wake-log tests is given. */
export type WaitRunOptions = Readonly<{ fleet?: string; codeHost?: ReturnType<typeof createFakeCodeHost>; until?: number; refusals?: number; onPrompt?: () => void }>;

import type { RunEvent } from "../../queue/run-log.ts";

/** A wake event of a run's log. */
export type WakeEvent = Extract<RunEvent, { kind: "wake" }>;

/** The pool a test ticks, which only ticks. */
export type TickablePool = Readonly<{ tick: () => Promise<void> }>;
