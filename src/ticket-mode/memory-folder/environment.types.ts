import type { MemoryFolderPlace } from "./place.types.ts";

/** What a session's memory variables are made from. */
export type MemorySessionGiven = Readonly<{ place: MemoryFolderPlace; name: string; temporaryDirectory: string; nodeOptions: string | undefined }>;
