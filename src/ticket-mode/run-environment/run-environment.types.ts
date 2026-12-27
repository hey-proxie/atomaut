import type { MemoryFolderPlace } from "../memory-folder/place.types.ts";
/** The environment of the Claude process in a pane, or null when it cannot be read: herdr names no Claude process there, or `/proc` refuses it. A read that fails says nothing about the run. The machine's own read asks herdr without holding the loop. */
export type PaneEnvironment = (pane: string) => Readonly<Record<string, string>> | null | Promise<Readonly<Record<string, string>> | null>;

/** What a run's environment is made from: the host file its ticket reads, if any, and the base of its private directory, when the pool gives runs one. */
export type RunEnvironmentOptions = Readonly<{ hostFile: string | undefined; runTmpBase?: string | undefined; memory?: MemoryFolderPlace | undefined; nodeOptions?: string | undefined }>;

/** What the variables of one run's temporary folders are made from. */
export type TemporaryEnvironmentGiven = Readonly<{ runTmpBase: string; runId: string; memory: MemoryFolderPlace | undefined; nodeOptions: string | undefined }>;

/** Reads a process's `environ` text by its pid. */
export type ProcessEnvironRead = (pid: number) => string;
