/**
 * The types of the upkeep seams: what a run of herdr's upkeep is given, and the record of the lines a run says. Nothing that runs.
 */
import type { StandingFacts } from "../migration/standing-facts.types.ts";
import type { HerdrNewest, HerdrRun, PluginActionRun } from "../herdr/herdr-program.types.ts";
import type { HerdrStatus, HerdrStatusFile } from "../herdr/herdr-status.types.ts";
import type { HerdrIntegration } from "../herdr-upkeep.ts";
import type { ServiceState } from "../service.ts";
import type { PluginFiles } from "../terminal-holder/terminal-release.ts";

/** The seams one run of herdr's upkeep is given: herdr, the plugins, the terminal service and the clock. */
export type HerdrUpkeepDependencies = Readonly<{
  herdr: HerdrRun;
  /** The integrations this host wants: no other is installed. */
  integrations: () => readonly HerdrIntegration[];
  /** The text of herdr's `plugins.json`, or null. */
  pluginsJson: () => string | null;
  /** `git ls-remote --tags` of a GitHub repository (`owner/repo`); throws when git fails. */
  remoteTags: (repository: string) => string;
  /** The directory of the `bun` this machine has (`~/.bun/bin` or on PATH), or null: a plugin's build runs `bun install`. */
  bunDir: () => string | null;
  /** The PATH a plugin's build would otherwise run with. */
  path: string;
  /** Whether a path exists: a plugin's root is looked in for its release, the folders its build leaves and its install step. */
  exists: (path: string) => boolean;
  /** The real path of a path, which says what a plugin's `bin` link names; the default is this machine's. */
  realpath?: PluginFiles["realpath"];
  /** Run a plugin's own step in its folder: the repair of a plugin that has one. */
  pluginAction: PluginActionRun;
  /** Says once what an update would else say every time. */
  standing: StandingFacts;
  /** The status file the last run wrote: what keeps a failed step's retry quiet when it fails the same way, and what says a terminal restart is owed. */
  lastStatus: () => HerdrStatusFile;
  terminalState: () => ServiceState;
  /** Write the terminal's unit again and restart it, so it runs the `plugin_root` now in `plugins.json`. Throws when the service manager refuses. */
  restartTerminal: () => void;
  /** herdr's newest version, read before the run. */
  newestHerdr: HerdrNewest;
  writeStatus: (status: HerdrStatus) => void;
  now: () => number;
}>;

/** What reinstalling one plugin needs: upkeep's seams but those that read and write the status file. */
export type PluginReinstallDependencies = Omit<HerdrUpkeepDependencies, "integrations" | "lastStatus" | "newestHerdr" | "writeStatus" | "standing">;

/** What a run says as it goes: `newlyFailed` holds the lines of `failed` that are plugin steps failing for the first time in this run. */
export type Lines = { said: string[]; failed: string[]; newlyFailed: string[] };
