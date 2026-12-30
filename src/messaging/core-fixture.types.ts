import type { resolveConfig } from "./core/config.ts";
import type { MessagingCapabilities } from "./providers/provider-contract.types.ts";

/** The settings one messenger harness is built with; every field is optional. */
export type HarnessOptions = {
  config?: Parameters<typeof resolveConfig>[0];
  capabilities?: Partial<MessagingCapabilities>;
  refuses?: boolean;
};
