import type { ExecOptions, PluginDeps as PluginDependencies } from "../../../src/plugins/manifest.ts";

/** Where the dry run is made from: a checkout on this host, and its `origin` address, which says whether to go over SSH. */
export type PushFrom = Readonly<{ checkout: string; origin: string }>;

/** The plugin's runner of a command, as the dry run calls it. */
export type PushRunner = PluginDependencies["execAsync"];

/** One command a test's stub git was asked to run: the program and its arguments, and the options it was given. */
export type PushCall = { args: readonly string[]; options?: ExecOptions };
