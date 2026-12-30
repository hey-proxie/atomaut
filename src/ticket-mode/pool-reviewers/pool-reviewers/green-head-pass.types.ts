// @ts-check
import type { TakeLook } from "../../outside-calls/claim-retry.types.ts";

/** Open pull request addresses, and the way to take a look. */
export type UrlsTake = { urls: readonly string[]; take: TakeLook };
