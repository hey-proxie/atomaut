import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../../src/plugins/manifest/messaging.types.ts";

/** The input of one `getUpdates` call: the guarded fetch, the token, the API address, the cancelling signal, the offset and the time limit. */
export type GetUpdatesInput = { guarded: ReturnType<RedactingFetch>; token: Secret; apiBase: string; signal?: AbortSignal; offset: number | undefined; timeoutSeconds: number; };

/** The Telegram access the polls use: the token, the fetch, the API address and the cancelling signal. */
export type UpdatesFromOptions = { token: Secret; fetch: typeof fetch; apiBase: string; signal?: AbortSignal; redactingFetch: RedactingFetch; };

/** One `getUpdates` call: from an offset, for up to a number of seconds, giving the updates it got. */
export type UpdatesPoll = (offset: number | undefined, timeoutSeconds: number) => Promise<unknown[]>;
