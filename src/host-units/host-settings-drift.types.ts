import type { existsSync, readFileSync } from "node:fs";

/** The host settings file and the seams that read it: its path, and the reader and existence check used for it. */
export type SettingsFileSeams = { settingsPath?: string; read?: typeof readFileSync; exists?: typeof existsSync; };

/** The seams of the effort check: the settings file, and the models the org declares, keyed by alias. */
export type EffortDriftSeams = SettingsFileSeams & { declared?: Record<string, DeclaredModel>; };

/** A model the org declares: its exact model id and the effort level the org asks for it. */
export type DeclaredModel = { id: string; effortLevel: string; };

/** What a read of the settings file gives: the `defaultMode` it names, or the cause of a read that failed. */
export type DefaultModeReading = { mode: unknown } | { cause: unknown };

/** A declared model whose effort entry in the settings file is missing, unrecognised or lower than the org asks. */
export type EffortShortfall = { alias: string; id: string; effortLevel: string; has: unknown; };
