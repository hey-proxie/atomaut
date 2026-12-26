import type { ProgramFinder } from "../checks.types.ts";
import type { HelperClient } from "../helper-link/helper-client.ts";
import type { Child, Processes } from "../seams.types.ts";

/** What a reply is synthesised with: the speech server, its voice, the processes and fetch that reach it, where a file goes, and the voice helper when there is one. */
export type Synthesis = Readonly<{
  url: string; voice: string; fetch: typeof fetch; processes: Processes; findProgram: ProgramFinder; temporaryDirectory: string; helper?: HelperClient;
}>;

/** `signal` aborts a reply that was cut, `hold` is told of the program playing it, with the file it plays when there is one, and `holdHelper` that the voice helper plays it. */
export type Playback = Readonly<{ signal: AbortSignal; hold: (child: Child, file?: string) => void; holdHelper: () => void }>;

/** A playback of a file: the playback, and the file the program plays. */
export type FilePlayback = Playback & Readonly<{ file?: string }>;

/** A reply to speak: its text, how it is synthesised, and how it is played. */
export type Reply = Readonly<{ text: string; synthesis: Synthesis; playback: Playback }>;

/** The program that plays a reply from a file, with the reply it plays. */
export type FileReply = Readonly<{ afplay: string; reply: Reply }>;
