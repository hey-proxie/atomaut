import type { PluginsApi } from "../plugin-settings/plugins-api.ts";

/** What the plugins page reads: the concerns, each plugin's state, the host file's bases and the note. */
export type PluginsView = Awaited<ReturnType<PluginsApi["read"]>>;

/** What an action answers once it is carried out: the sentence it says, whether the change was made, and what is in force after it. */
export type Acted = { said: string; changed: boolean; inForce: string[] };

/** A plugin named in an action, by its name. */
export type PluginRef = { name: string };
