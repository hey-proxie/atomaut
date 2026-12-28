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
