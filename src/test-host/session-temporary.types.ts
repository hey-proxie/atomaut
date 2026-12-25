import type { ReviewTrust } from "../review/review-trust.ts";

/** What {@link privateTemporaryEnvironment} answers: the variable to start the session with, or why it starts without one. */
export type PrivateTemporary = Readonly<{ env: Record<string, string>; refusal?: undefined }> | Readonly<{ env: Record<string, never>; refusal: string }>;

/** One reviewer that opens its own directory: its session, how far its pull request is trusted and the base it runs under. */
export type ReviewerOpensCase = { session: string; trust: ReviewTrust; base: string };

/** What a spawn of a session records: the base it was given, when it was given one, and the environment it was spawned with. */
export type SpawnRecord = { tmpBase?: string; env?: Record<string, string> };
