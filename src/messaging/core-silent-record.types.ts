/** Replaces some of the fake provider's methods, to model a provider that misreports. */
export type ProviderOverride = { send?: (message: any) => Promise<any> };
