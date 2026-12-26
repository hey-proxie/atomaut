/** What a pull request's row looked like to the queue in one ejection scenario, and the one thing each control changes. */
export type EjectionCase = { ejectedAt?: string; queued?: boolean; unread?: boolean; refuse?: Error };
