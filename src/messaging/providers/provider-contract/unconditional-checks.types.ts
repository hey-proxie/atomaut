import type { MessagingProvider } from "../provider-contract.types.ts";

/** A check that runs for every provider. */
export type ProviderCheck = (provider: MessagingProvider) => Promise<void> | void;
