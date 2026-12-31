/**
 * What one onboard run is given: its options, its injected dependencies and the session its steps share.
 */
import type { LoadResult } from "../../plugins/activation/loader.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { Catalog, PluginDependencies } from "../../plugins/manifest.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import type { Account, ProgramRunner } from "../github-account/gh-account.types.ts";
import type { Environment } from "../paths.types.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import type { RunResult, ServiceName, UpdateChannel } from "../service.ts";
import type { ShellDependencies } from "../shell-command/shell-command.types.ts";
import type { OnboardOutput } from "./onboard-output.types.ts";
import type { ServiceOutcome } from "./service-starts.types.ts";

/** The options one onboard run is given, from its flags and its profile. */
export type OnboardOptions = Readonly<{
  repos: readonly string[];
  keychain: string | undefined;
  keyFile: string | undefined;
  /** The profile to set up from: a name under `<ATOMAUT_HOME>/profiles`, or a path with a `/` (`--profile`). Undefined keeps the flags-only path. */
  profile: string | undefined;
  start: boolean;
  /** Set up the web terminal (`--no-terminal` leaves it alone). */
  terminal: boolean;
  /** Register the auto-update service (`--no-auto-update` does not, and marks updates as off on purpose). */
  autoUpdate: boolean;
  /** The channel auto-update follows, written to `<home>/update-channel`; undefined leaves the file as it is. */
  updateChannel: UpdateChannel | undefined;
  /** Show the internal lines too (`--verbose`): the commands, the plugin names, each service (A11-222). */
  verbose: boolean;
}>;

/** The injected dependencies of one onboard run: the terminal, the files, the programs and the services, each a seam a test can replace. */
export type OnboardDependencies = Readonly<{
  env: Environment;
  home: string;
  platform: NodeJS.Platform;
  /** The CPU (`process.arch`): which herdr build this machine takes, and the hand command that names it (A11-223). */
  arch: string;
  /** A person is at the terminal, so what no flag gave can be asked. */
  interactive: boolean;
  ask: (question: string) => Promise<string>;
  /** Ask without echoing what is typed. */
  askHidden: (question: string) => Promise<string>;
  /** Runs a program for a plugin's onboard steps (`security`, `claude mcp`): its exit status and what it printed. `inherit` gives it this terminal, for a prompt that does not echo. */
  exec: PluginDependencies["exec"];
  /** The registry's catalog (A11-158): which plugins a provider block may name. A test passes its own. */
  catalog: () => Catalog;
  /** The bundled plugins the providers enable, loaded (A11-159): a test injects its own, so no plugin module is imported. */
  loadPlugins: (providers: Providers, pluginDependencies: PluginDependencies) => Promise<LoadResult>;
  readFile: (path: string) => string;
  writeFile: (path: string, text: string) => void;
  /** Whether a path exists: the profile and the plugin's record. */
  exists: (path: string) => boolean;
  isDirectory: (path: string) => boolean;
  /** The names in a directory; THROWS when it cannot be read, which the picker says: the checkouts onboard finds in the folder it runs in (A11-186). */
  listDir: (path: string) => string[];
  /** The folder onboard runs in (A11-186): where it looks for checkouts first, and where it clones to by default. */
  cwd: string;
  /** The code host, loaded only when a person is asked for repositories at a terminal (A11-186). */
  codeHost: () => CodeHost;
  /** Picking from a list, yes or no, and a prefilled line: how a terminal is asked for repositories (A11-186). */
  prompts: Prompts;
  now: () => Date;
  /** The `fetch` a plugin's steps reach the network with: the Linear step checks the key against Linear (A11-222). */
  fetch: typeof fetch;
  /** Draw ✓ and ✗ in colour (A11-222): a terminal is attached and `NO_COLOR` is not set. */
  color: boolean;
  /** The `bun` this machine has, installed into `~/.bun/bin` when it has none. */
  ensureBun: () => Promise<{ path: string; installed: boolean }>;
  /** Put the herdr this release pins into herdr's install dir (A11-223); THROWS `HerdrInstallRefusalError` with the reason when it cannot. */
  installHerdr: () => Promise<{ path: string; version: string }>;
  /** Put `directory` last on this process's PATH (so it shadows nothing the person already has), so the herdr just installed is found by the steps and services that follow. */
  putOnPath: (directory: string) => void;
  /** The text of herdr's `plugins.json`, or null. */
  herdrPlugins: () => string | null;
  /** The newest release tag of a herdr plugin's GitHub repository (A11-184); throws with the reason when it cannot be read or the repository has none. */
  newestPluginTag: (repository: string) => string;
  /** Run a program (`herdr`, `claude`, `gh`) with `env` added to this process's, and say what it returned. */
  run: (file: string, arguments_: string[], environment?: Environment) => RunResult;
  /** The first executable called `name` on PATH, or null. */
  which: (name: string) => string | null;
  /** The GitHub CLI as `account` (A11-106): the gh stack extension is listed and installed through it. */
  ghAs: (account: Account) => ProgramRunner;
  /** What the person's login shell runs for `atomaut`, and the copy it ends in (A11-285). A test injects one, so no shell is started. */
  shell: ShellDependencies;
  /** The checks `atomaut doctor` runs, read now: printed as onboard's last report (A11-145). */
  diagnose: () => Promise<Check[]>;
  /** The Chromium builds this machine has, read now: onboard installs what is missing, and says what it cannot (A11-151). */
  chromium: () => ChromiumReport;
  /** Whether this process runs as root, so the system libraries are installed without `sudo` (A11-151). */
  isRoot: () => boolean;
  /** Start the named services, in order. @returns what became of each */
  startServices: (names: readonly ServiceName[]) => Promise<ServiceOutcome[]>;
  /** Unloads the listener on a Mac where no messaging is set (HEY-374). Never throws. */
  keepListener: () => ConventionsUpdate;
  out: Pick<Console, "log">;
}>;

/** One onboard run's session: the injected dependencies, and the output every step speaks through (A11-222). */
export type Session = OnboardDependencies & Readonly<{ say: OnboardOutput }>;

/** What onboard's herdr step reads of the machine (HEY-19): the part of `OnboardDependencies` it touches, and the output it speaks through. */
export type HerdrStepDependencies = Pick<OnboardDependencies, "which" | "exists" | "env" | "home" | "platform" | "arch" | "installHerdr" | "putOnPath"> & Readonly<{ say: OnboardOutput }>;
