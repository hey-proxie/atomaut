import type { ReviewTrust } from "../review/review-trust.ts";
import type { MemoryFolderPlace } from "../ticket-mode/memory-folder/place.types.ts";

/** What {@link privateTemporaryEnvironment} answers: the variable to start the session with, or why it starts without one. */
export type PrivateTemporary = Readonly<{ env: Record<string, string>; refusal?: undefined; memoryRefusal?: string }> | Readonly<{ env: Record<string, never>; refusal: string; memoryRefusal?: undefined }>;

/** The memory folders' place, and the `NODE_OPTIONS` the session had before the preload is appended. */
export type SessionMemory = Readonly<{ place: MemoryFolderPlace; nodeOptions: string | undefined }>;

/** One reviewer that opens its own directory: its session, how far its pull request is trusted and the base it runs under. */
export type ReviewerOpensCase = { session: string; trust: ReviewTrust; base: string };

/** What a spawn of a session records: the base it was given, when it was given one, and the environment it was spawned with. */
export type SpawnRecord = { tmpBase?: string; env?: Record<string, string> };
