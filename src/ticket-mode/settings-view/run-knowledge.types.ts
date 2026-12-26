import type { HeldRun } from "../queue/queue-pins.ts";
import type { KnownTree } from "../settings/unknown-settings.types.ts";

/** A run and the version it runs, as a line names it. */
export type NamedRun = Readonly<{ run: string; version: string }>;

/** The runs whose version does not know the key, and those whose version cannot be read; each list is left out when empty. */
export type RunKnowledge = Readonly<{ runsWithoutIt?: readonly NamedRun[]; runsNotRead?: readonly NamedRun[] }>;

/** The runs that hold a version, the folder the board itself runs from, what this version knows, and what a folder's version knows. */
export type RunKnowledgeSources = Readonly<{ runs: readonly HeldRun[]; ownRoot: string; known: KnownTree; settingsOf: (root: string) => Promise<KnownTree | null> }>;

/** Whether a folder's version knows what a set needs, given its settings (null when they cannot be read). */
export type SettingsMatch = (settings: KnownTree | null) => boolean;
