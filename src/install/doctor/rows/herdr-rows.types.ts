import type { PluginEntries } from "../../herdr-upkeep.ts";
import type { InstalledPlugin } from "../../herdr/herdr-plugins.types.ts";
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";

/** What a herdr plugin row reads, and what its repair runs on. */
export type PluginRowDependencies = Pick<DoctorDependencies, "herdrPlugins" | "exists" | "realpath" | "repairs">;

/** The session whose herdr server a scope row is about, and whether the herdr service is registered. */
export type HerdrScopeSession = { session: string; registered: boolean };

/** One herdr plugin as its status row reads it: its repo, the row's name, where it is with its newest release, and its installed entries. */
export type PluginStatusRow = { repo: string; name: string; at: string; found: PluginEntries };

/** A step the last `atomaut update` recorded: its command and the release it was for. */
export type RecordedStep = { command: string; tag: string };

/** A recorded step that did not take, with the output herdr printed. */
export type RecordedFailure = { command: string; tag: string; output: string };

/** A plugin whose recorded step did not take, as its row names it: its repo, the row's name, and where it is. */
export type FailedStepPlugin = { repo: string; name: string; where: string };

/** A herdr plugin whose folder lacks the build folders herdr needs: its repo, its copy in plugins.json, and the folders it lacks. */
export type UnbuiltPlugin = { repo: string; copy: InstalledPlugin; missing: readonly string[] };
