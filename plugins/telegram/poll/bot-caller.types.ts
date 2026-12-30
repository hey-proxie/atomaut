import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../../src/plugins/manifest/messaging.types.ts";

/** The options of a Bot API method call: the signal that cancels it and its time limit in milliseconds. */
export type CallOptions = { signal?: AbortSignal; timeoutMs?: number; };

/** One Telegram Bot API method, as a function: the method's name, its payload and its call options. */
export type Caller = (method: string, payload: Record<string, unknown>, options?: CallOptions) => Promise<unknown>;

/** The Telegram access a caller is built with: the token, the fetch, the API address and the redacting fetch. */
export type CallerOptions = { token: Secret; fetch: typeof fetch; apiBase: string; redactingFetch: RedactingFetch; };

/** What one method call is made with: the guarded fetch, the token, the API address, the method, its payload and its options. */
export type CallMethodInput = { guarded: typeof fetch; token: Secret; apiBase: string; method: string; payload: Record<string, unknown>; options?: CallOptions; };
