import type { Repair } from "../plugins/manifest.ts";
/**
 * `manualFix`: `host:install` writes no line of it (the chairman runs a root command), so the host-drift gate must not wake a session every tick to run `host:install` (#3703). `repair` (A11-500): what
 * `host:check --fix` runs for it, or the escalation item that leaves it for a person; a finding with none has no command that could know its fix.
 */
export type Finding = { unit: string, problem: string, detail: string, manualFix?: boolean, repair?: Repair };

/** Every read the crash-preparedness findings make, injected. `listDir` names a directory's entries and `readFile` returns a file's text; both throw what the file system throws. */
export type HostReads = { readFile: (path: string) => string, listDir: (path: string) => string[] };

/** One live hang setting to check: its key and wanted value, the reader of the live values, and the differences found so far. */
export type HangValueNote = { key: string; value: string; readFile: (path: string) => string; differs: string[]; };
