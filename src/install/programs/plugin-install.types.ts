import type { PluginState } from "../../ticket-mode/plugin-settings/plugins.ts";
import type { RunResult } from "../service.ts";

/**
 * A program run with its arguments, as a `RunResult`. `claude` and `gh` are run through it. Every program runs through it, so a test sees each command and answers it; none is run here.
 */
export type Run = (file: string, arguments_: string[]) => RunResult;

/** Where the install record is read from: the plugins' state is asked of it through `pluginStates`. */
export type PluginRecord = Readonly<{ read?: (path: string) => string; exists?: (path: string) => boolean; record?: string }>;

/** One marketplace `claude plugin marketplace list --json` names: its name, where it came from, and its repository when it came from GitHub. */
export type MarketplaceEntry = Readonly<{ name: string; source: string; repo: string | null }>;

/** The seams the conventions install runs through: the way programs are run, the plugin's state, and a file's text. */
export type ConventionsDependencies = Readonly<{
  run: Run;
  /** The plugin's state for a session, as the install record gives it, and the folder a session in it would run from. */
  stateOf: (plugin: string) => PluginState;
  /** A file's text, for a plugin's manifest; defaults to reading the file. */
  read?: (path: string) => string;
}>;

/** One install as the install record holds it: its scope, the project it is for, and its folder. */
export type RecordedInstall = { scope: "user" | "project"; projectPath?: string; installPath: string };

/** The plugin a conventions install adds, and the repository it is added from. */
export type ConventionsTarget = Readonly<{ plugin: string; repo: string }>;

/** What installing the conventions plugin did: each step, one line, and the install's files when a session can load them. */
export type ConventionsStep = Readonly<{ lines: readonly string[]; installPath: string | null }>;

/** One step of the install: the line it says, and whether the install stops there. */
export type InstallStep = Readonly<{ line: string; failed: boolean }>;

/** What updating the conventions plugins said: each line, and each step that failed (which never fails `atomaut update`). */
export type ConventionsUpdate = Readonly<{ said: readonly string[]; failed: readonly string[] }>;

/** What updating one plugin said: the version it moved by, the step that failed, or neither. */
export type PluginUpdate = Readonly<{ said?: string; failed?: string }>;

/** Reads a file's text, given its path. */
export type FileReader = (path: string) => string;

/** The plugin's state for a session, given the plugin's name. */
export type PluginStateOf = (plugin: string) => PluginState;
