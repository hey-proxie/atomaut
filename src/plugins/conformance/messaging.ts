// @ts-check
/**
 * Every provider's own test already calls `runProviderConformance` in `src/messaging/provider-contract.ts`, the only definition of a provider, so this suite re-exports it rather than keeping a second one that could disagree. It returns `{ passed, skipped }` and throws a `ConformanceError` listing every failure.
 */
export { runProviderConformance as runMessagingConformance } from "../../messaging/provider-contract.ts";
