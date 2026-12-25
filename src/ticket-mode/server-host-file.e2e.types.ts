/** What the host-file refusal waits for: the queue file it is saved to, and the refusal the queue must show. */
export type RefusedOnceGiven = Readonly<{ queuePath: string; refusal: string }>;
