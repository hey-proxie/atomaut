import type { Asker, Finding } from "../agents/codex-drift.types.ts";

/** The feature defaults of the CLI and of the daemon, or the finding that says one could not be read. */
export type FeatureDefaultsPair = { client: Map<string, boolean> | Finding; daemon: Map<string, boolean> | Finding; };

/** The options of reading the feature defaults of the two builds. */
export type FeatureDefaultsOfBuildsOptions = { asked: Asker; home: string; managedCodexPath: unknown; };

/** One feature whose default differs between the CLI and the daemon. */
export type DifferingDefault = { flag: string; client: boolean; daemon: boolean; };

/** The options of noting the differing feature defaults. */
export type NoteDifferingOptions = { client: Map<string, boolean>; daemon: Map<string, boolean>; differing: DifferingDefault[] };

/** A boolean setting read from a line of `codex features list`: its name and its value. */
export type BooleanSetting = { name: string, value: boolean };
