/** What a messaging plugin needs of core at run time. */
import type { Secret } from "../../messaging/providers/secret.types.ts";

/**
 * What a messaging plugin needs of core at run time, since it imports core's types only (A11-162): the secret by reference (a file read only when its mode is 0600 and its owner is the
 * running user), the fetch that cannot leak it, the chairman's ids, the announcements channel, and an injected clock. Each is the module's own function; a test of a plugin gives the same.
 */
export type MessagingHelpers = Readonly<{
  redactingFetch: RedactingFetch;
  readSecretFile: (path: string) => Secret;
  secretFileProblem: (path: string) => string | null;
  readChairman: (path: string) => { userId: number; chatId: number };
  readAnnouncementsChatId: (path: string | null) => number | undefined;
  /** The wait a provider takes between retries and between the parts of a long message; the real clock unless a caller injects one. */
  sleep?: (ms: number) => Promise<void>;
}>;

/** `redactingFetch` of `src/messaging/providers/secret.ts`: a fetch whose failures cannot carry the secret. */
export type RedactingFetch = <F extends typeof fetch>(fetchImpl: F, secret: Secret) => F;
