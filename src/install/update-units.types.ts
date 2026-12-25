import type { migrateInstall } from "./tool-copy/tool-migrate.ts";
import type { Run } from "./programs/plugin-install.types.ts";

/** The program a migration runs: its file, its arguments, and the environment it runs with when one is given. */
export type RunProgram = (file: string, arguments_: string[], environment?: Record<string, string | undefined>) => ReturnType<Run>;

/** What `migrateThroughCurrent` is given: the install, the code the update runs from, the in-process fallback, and the seams a test replaces. */
export type Through = Readonly<{
  tool: string; oldRoot: string; inProcess: () => string[];
  run?: RunProgram; exists?: (path: string) => boolean; node?: string; env?: NodeJS.ProcessEnv; warn?: (line: string) => void;
}>;

/** What `migrateInstall` is given when it is not the host's own: a test's stand-in machine. */
export type Overrides = Partial<Parameters<typeof migrateInstall>[0]>;

/** The options of the program: where its lines go, and the arguments that replace the host's own. */
export type MainOptions = Readonly<{ out?: Pick<Console, "log" | "error">; overrides?: Overrides }>;

/** A case of the migration test's stand-in: whether `current` has the program it runs. */
export type ThroughCase = { hasProgram?: boolean };

/** A program the migration test saw run: its file, its arguments, and the environment it ran with. */
export type RanProgram = { file: string; args: string[]; env: Record<string, string | undefined> | undefined };

/** Where a warning goes: the line alone. */
export type Warn = (line: string) => void;
