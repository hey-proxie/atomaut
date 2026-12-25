/** A host file as the listener tests read it: the messaging block, when there is one. */
export type HostWithMessaging = { tickets?: { messaging?: unknown } };

/** A messaging block with the provider it names. */
export type ProviderNamed = { provider: string };

/** The answer the listener switch gives a test: whether the listener started, and what it said when it did not. */
export type ListenerAnswer = { ok: boolean; said: string };
