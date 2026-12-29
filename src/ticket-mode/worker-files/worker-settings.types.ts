import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";

/** The hook command a settings file names: this tool's `ticket:hook`, by absolute path, so it runs without the tool on `PATH`. */
export type HookCommand = Readonly<{ node: string; bin: string }>;

/** What a worker's settings are written from. */
export type WorkerSettingsInput = {
  model: string; ticketDir: string; readDirs: readonly string[]; hook: HookCommand; plugins?: readonly string[]; writer?: Pick<TrackerWriting, "createTool">;
  renamed?: RenamedTools;
};

/** What a worker's hook settings are written from. */
export type HookSettingsInput = { hook: HookCommand; ticketDir: string; writer: Pick<TrackerWriting, "createTool"> | null; renamed: RenamedTools };

/** A model and its effort, with the folders it may add. */
export type ModelChoice = { name: string; model: string; effort: string; addDirs: readonly string[]; resume?: string; hostFile?: string | undefined };

/** One command of a hook in a settings file. */
export type HookEntry = { type: string; command: string; args: string[]; timeout?: number };

/** The hooks of one event, with the tools they are for when the event has tools. */
export type HookGroup = { matcher?: string; hooks: HookEntry[] };

/** The hooks a worker's settings file names, by event. */
export type WorkerHooks = Record<"SessionStart" | "Stop" | "PreToolUse" | "PostToolUse", HookGroup[]>;

/** A worker's settings file. `enabledPlugins` is left out on a machine that names no plugin. */
export type WorkerSettingsFile = {
  autoMemoryEnabled: boolean; model: string; permissions: { defaultMode: string; additionalDirectories: string[] };
  enabledPlugins?: Record<string, boolean>; statusLine: unknown; hooks: WorkerHooks;
};
