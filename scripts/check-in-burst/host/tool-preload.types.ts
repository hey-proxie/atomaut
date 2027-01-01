/**
 * The types of `tool-preload.ts`.
 */
import type { RequestTimes } from "./parts.types.ts";

/** What `diagnostics_channel` says of a request of `fetch`. */
export type Told = Readonly<{ request: { path: string }; response?: { statusCode: number } }>;

/** What a request's times become when one more thing is said of it. */
export type Noted = (kept: RequestTimes, told: Told) => RequestTimes;
