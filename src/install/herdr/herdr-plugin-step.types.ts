import type { Env as Environment } from "../paths.types.ts";
import type { RunResult } from "../service.ts";
import type { HerdrRun, PluginActionRun } from "./herdr-program.types.ts";

/** How one install is made: the command it is said and recorded with, the run of it, who printed its output, and, for a command that only works there, ` in <folder>` for its failure line. */
export type InstallStep = Readonly<{ command: string; run: (environment: Environment) => RunResult; speaker: string; folder: string }>;

/** What making an install asks of the machine. */
export type InstallSeams = Readonly<{ herdr: HerdrRun; pluginAction: PluginActionRun; exists: (path: string) => boolean }>;

/** The plugin an install is for: its `repo`, the release `tag`, and `repairRoot`: the folder of the plugin when it is on that release and only has to be made whole, else null. */
export type PluginInstallTarget = Readonly<{ repo: string; tag: string; repairRoot: string | null }>;
