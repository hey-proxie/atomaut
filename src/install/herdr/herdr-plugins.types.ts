/** What herdr's `plugins.json` says of one installed copy of a plugin. */
export type InstalledPlugin = Readonly<{
  /** The manifest id herdr keys the copy by; the argument of `herdr plugin uninstall`. */
  pluginId: string;
  /** The ref it was asked for (null for none, or the default branch). */
  ref: string | null;
  /** The commit it resolved to. */
  commit: string | null;
  /** Where it is installed (`plugin_root`), when that is an absolute path. */
  root: string | null;
}>;

/** Every copy of one repository: the one that counts, and the superseded ones a release's id rename left behind. */
export type PluginEntries = Readonly<{ current: InstalledPlugin; stale: readonly InstalledPlugin[] }>;

/** One copy of a plugin in `plugins.json`, with when it was installed and where it sits in the file. */
export type Candidate = Readonly<{ plugin: InstalledPlugin; installedAt: number; index: number }>;
