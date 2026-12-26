/** One order the per-pull-request gate makes, as these tests read it: its session, its cause, its cause key, its discriminator and its prompt. */
export type Order = { session: string, cause: string, causeKey: string, discriminator: string, prompt: string };

/** A pull request's patch read: the patch ids it was enriched with, keyed by head, when the list was read. */
export type PatchRead = { patchIds?: Record<string, string> };

/** A pull request's patch read when the required list is unread: no patch ids are read. */
export type UnreadPatchRead = { patchIds?: unknown };
