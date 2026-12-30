import type { HostAlertState } from "../host-alerts.types.ts";

/** What one read, called `name`, answered: its value, or the first line of why it has none. */
export type Answer<T> = Readonly<{ name: string; value: T }> | FailedRead;

/** A read that failed: what it is called, and the first line of why. */
export type FailedRead = Readonly<{ name: string; error: string }>;

/** A read of the host, answering now or after a wait. */
export type HostRead<T> = () => Promise<T> | T;

/** What {@link attempt} is given: the board's host alert state, what the read is called, the read, the value kept when it fails, and how long it is waited for. */
export type AttemptOptions<T> = { state: HostAlertState; name: string; read: HostRead<T>; previous: T; ms: number };
