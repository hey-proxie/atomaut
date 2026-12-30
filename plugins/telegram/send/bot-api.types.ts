import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { LinePrinter } from "../index.types.ts";

/** A deadline the provider gives a request: a signal that aborts it after the milliseconds given. */
export type Deadline = (ms: number) => AbortSignal;

/** A pause of the given milliseconds, waited out before the next call. */
export type Sleep = (ms: number) => Promise<void>;

/** What the HTTP calls of one provider share: the token, the fetch, the endpoint, the deadline, the pause between retries and the log. */
export type Wire = {
  token: Secret; guardedFetch: typeof fetch; apiBase: string;
  deadline: Deadline; sleep: Sleep; note: LinePrinter;
};

/** The part of a provider's wire a single HTTP request needs: the token, the fetch, the endpoint and the deadline. */
export type PostWire = Pick<Wire, "token" | "guardedFetch" | "apiBase" | "deadline">;

/** Whether a retry was spent before a failure. */
export type RetryFlag = { retried: boolean; };
