import type { MessagingProvider } from "../provider-contract.types.ts";

/** A check that runs only when its `applies` says so: the reason it is skipped, and what it runs. */
export type ConditionalCheck = { applies: (provider: MessagingProvider) => boolean; reason: string; run: (provider: MessagingProvider) => Promise<void>; };
