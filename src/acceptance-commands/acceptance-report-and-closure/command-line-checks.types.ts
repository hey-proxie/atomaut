import type { JobCapabilities } from "../command-classes-and-declarations/result-and-capability.types.ts";
import type { CommandTable } from "../suite-and-checkout-commands/script-entries-and-command-table.types.ts";

/** The verdict on a `tsx --test` line's file arguments: all of them resolve, some match nothing, or the line cannot be read past a construct. */
export type FileArgumentCheck = { ok: true; } | { ok: false; missing: string[]; } | { ok: false; unparseable: string; };

/** The refusal half of a file-argument check: the patterns that match nothing, or the construct that hides the arguments. */
export type FileArgumentRefusal = { ok: false; missing: string[]; } | { ok: false; unparseable: string; };

/** The options a command line is classified with: whether a token is an executable, the job's capabilities, the section, and the command table. */
export type ClassifyOptions = {
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  section?: "ACCEPTANCE" | "REFUTATION"; commands?: CommandTable | null;
};

/** Whether a token names an executable on this machine. */
export type ExecutableCheck = (token: string) => boolean;
