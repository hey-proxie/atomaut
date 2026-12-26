import type { CallOptions } from "../board/board-client.types.ts";

/** One read a doctor check made: its path, and the options it was given. */
export type ReadCall = Readonly<{ path: string; options?: CallOptions }>;
