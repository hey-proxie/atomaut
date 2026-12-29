import type { MessagingProvider } from "./providers/provider-contract.types.ts";

/** Replaces some of the fake provider's methods, to model a provider that misreports. */
export type ProviderOverride = Partial<Pick<MessagingProvider, "send">>;
