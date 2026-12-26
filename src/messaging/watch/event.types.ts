/** One action button a watcher offers under a fact. */
export type EventAction = { label: string; data: string };

/**
 * A fact a watcher reports, as it comes out of the door in `event.ts`. `firstSeenAt` is milliseconds since the epoch once normalised. `actions` are the
 * buttons the watcher offers under this fact (none for most kinds); the core hands them to a provider that declares `buttons`, and whether the data means
 * anything is the answers path's, not this module's.
 */
export type MessagingEvent = {
  key: string; kind: string; severity: string; firstSeenAt: number; text: string;
  links: string[]; resolved: boolean; state: string; actions: readonly EventAction[];
};

/** An event that declares the state of its fact. */
export type EventWithState = { state: string; };
