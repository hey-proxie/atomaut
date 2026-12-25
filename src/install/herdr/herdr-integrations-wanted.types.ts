import type { Env as Environment } from "../paths.types.ts";

/** What says whether a host has opencode: the environment, the person's home and whether a path exists. */
export type OpencodeHost = Readonly<{ env: Environment; home: string; exists: (path: string) => boolean }>;
