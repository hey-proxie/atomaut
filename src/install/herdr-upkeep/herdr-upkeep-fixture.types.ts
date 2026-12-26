/**
 * Types of `herdr-upkeep-fixture.ts`: the stand-in worlds the herdr upkeep tests run against.
 * @module
 */
import type { ServiceState } from "../service.ts";
import type { HerdrStatusFile } from "../herdr-upkeep.ts";
import type { HerdrNewest } from "../herdr/herdr-program.types.ts";

/** Where one copy of the web UI comes from: the `ref` asked for (false for none), the `commit` it resolved to, and when it was installed (`installedAt`, unix ms). */
export type WebUiSource = Readonly<{ ref: string | false; commit?: string; installedAt?: number }>;

/** The commit and install time a plugin entry records, when the test gives them. */
export type InstallRecord = { commit?: string; installedAt?: number };

/** The options of `statusText`: the opencode state, and the agents whose line herdr leaves out. */
export type StatusTextOptions = { opencode?: string; unlisted?: readonly string[] };

/** The entry of `plugins.json` a test can name by its `source`: a plugin whose source repository is `repo`. */
export type PluginWithSource = { source?: { repo?: string } };

/** A plugin entry as herdr writes it, identified by its manifest id `plugin_id`. */
export type PluginIdentity = { plugin_id?: string };

/**
 * How a world starts. `fail` makes a command fail. `plugins` is the start of `plugins.json` (the web UI at `ref` under its old id when it is not given); `rename` makes `plugin install` ADD an entry under the new
 * manifest id, as herdr does for v0.4.16; `unchanged` makes an install exit 0, print, and change nothing; `lingers` makes `plugin uninstall` exit 0 and leave the entry; `last` is the status file the last run wrote;
 * `unbuilt` names the build folders missing from the plugin's root (A11-500), which an install puts back unless `buildFails`; `release` gives the root a whole prebuilt release, and `launcher` the plugin's own
 * install step, which downloads one unless `buildFails` (HEY-78).
 */
export type Start = {
  claude?: string; codex?: string; opencode?: string; ref?: string | false; installed?: boolean; remote?: string; terminal?: ServiceState; bun?: string | false; newest?: HerdrNewest; fail?: string[]; unchanged?: boolean;
  extraPlugins?: object[]; plugins?: object[]; rename?: boolean; lingers?: boolean; last?: HerdrStatusFile; restartFails?: boolean; unbuilt?: string[]; buildFails?: boolean;
  /** Agents whose line `herdr integration status` does not print at all: a herdr build that predates them (PR review, 2026-12-06). */
  unlisted?: string[];
  release?: boolean; launcher?: boolean;
  /** Where the host has opencode (HEY-341): its program on the PATH (the default), its config directory only, or nowhere. */
  opencodeOn?: "path" | "config" | "nowhere";
};

/** What a world holds now: herdr's integrations, the web UI's ref, `plugins.json`'s entries, the build folders missing from the root, and whether it has a release. */
export type State = { claude: string; codex: string; opencode: string; ref: string | null; plugins: object[]; unbuilt: string[]; release: boolean };
