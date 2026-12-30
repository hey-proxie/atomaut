import type { CatalogPlugin } from "../manifest.types.ts";
import type { PluginSettings } from "../manifest/module.types.ts";
import type { Outgoing, OutgoingMachine } from "./cli.types.ts";

export type Run = Readonly<{ status: number; out: string; err: string }>;

/** What loading the plugin a change leaves records, so a test reads which plugins were released, with which settings, and in what order against the write. */
export type Left = { plugin: string; settings: PluginSettings; hostBefore: string };

/**
 * A scratch host file holding `initial`, and a runner of one command against it that captures what it says. `outgoing` answers for a plugin the command leaves.
 * @param initial the host file's text when the test starts
 * @param project the project file's path, or undefined for none
 * @param outgoing answers for the plugin a command leaves, given the host file's path and the list it is recorded in
 */
export type OutgoingOf = (hostPath: string, left: Left[]) => OutgoingFactory;

export type Place = { hostPath: string; project?: string; outgoing?: OutgoingOf; left: Left[] };

/** A scratch host file made by `scratch`: its folder and host file, a runner of one command against it, the host file's text and backup, and the plugins a command left. */
export type Scratch = {
  directory: string;
  hostPath: string;
  run: (...argv: string[]) => Promise<Run>;
  text: () => string;
  backup: () => string | null;
  left: Left[];
};

/** Makes the outgoing plugin's release and restore, for the plugin a command leaves, given its catalog entry and settings. */
export type OutgoingFactory = (plugin: CatalogPlugin, settings: PluginSettings, machine: OutgoingMachine) => Promise<Outgoing>;
