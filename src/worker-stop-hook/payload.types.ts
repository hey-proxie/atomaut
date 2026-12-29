import type { HookPayload } from "../agents/worker-stop-hook.types.ts";

/** The payload of a hook whose JSON is an object: the one field read, as a boolean. */
export type PayloadAccepted = { payload: HookPayload };

/** The payload of a hook that could not be read: why. */
export type PayloadUnreadable = { unreadable: string };

/** The result of reading the hook's payload. */
export type PayloadReading = PayloadAccepted | PayloadUnreadable;
