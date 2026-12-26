import type { createCodeHost } from "./code-host/code-host.ts";

/** One operation of the code host, run against a host, that answers a promise. */
export type HostOperation = (host: ReturnType<typeof createCodeHost>) => Promise<unknown>;

/** Reads the source text of a file of the plugin. */
export type FileReader = (file: string) => string;
