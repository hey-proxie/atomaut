import type { SwitchListener } from "../../install/listener/listener-switch.types.ts";
import type { saveEdit } from "../../ticket-mode/settings-view/settings-edit.ts";
import type { Change } from "../../ticket-mode/settings-view/settings-edit.types.ts";
import type { ImportModule } from "../activation/loader.types.ts";
import type { Catalog, CatalogPlugin } from "../manifest.types.ts";
import type { PluginSettings, StepResult } from "../manifest/module.types.ts";
import type { Plan, PlanContext } from "./manage.types.ts";

/** A plugin that is about to stop being the enabled one of its concern, loaded: the name it answers to on this machine (null when it has none), and its release. */
export type Outgoing = Readonly<{
  machineName: string | null;
  release: () => StepResult;
  /** Puts back what `release` removed, when the change is refused after it ran. Absent for a plugin that has none to put back. */
  restore?: (released: StepResult) => StepResult;
}>;

/** Where an outgoing plugin is loaded to run: the state directory it keeps its files in, and how its module is imported. */
export type OutgoingMachine = Readonly<{ stateDir: string; importModule?: ImportModule }>;

/** When each change is in force, and the file the save kept: null when nothing was saved. */
export type Written = Readonly<{ inForce: readonly string[]; backup: string | null }>;

/** A plan on its way to the file: the changes to save, and the plugin they leave. */
export type PlanWrite = Readonly<{ plan: Plan; outgoing: Outgoing | null; changes: readonly Change[] }>;

/** What the caller agreed to: the dangerous keys it confirmed, and the hash of the file it read. */
export type Consent = Readonly<{ confirmed: readonly string[]; base?: string }>;

/** What the release took off, and what the save wrote. */
export type Release = Readonly<{ released: StepResult | null; saved: Awaited<ReturnType<typeof saveEdit>> }>;

/** What the command reads and writes: the host file, the catalog and where its words go. A test passes a scratch file and its own catalog. */
export type PluginCliDependencies = Readonly<{
  hostPath: string;
  catalog: Catalog;
  log: (line: string) => void;
  error: (line: string) => void;
  /** The project's declaration, when it is not the primary's (a test's). */
  projectPath?: string;
  /** Loads a plugin that a change switches off, given the settings it has. The default imports its module and builds it for this machine; a test passes its own. */
  outgoing?: (plugin: CatalogPlugin, settings: PluginSettings, machine: OutgoingMachine) => Promise<Outgoing>;
  /** Starts or stops the listener as a change turns messaging on or off (HEY-374). Absent, nothing is switched. */
  switchListener?: SwitchListener;
}>;

/** What one command was given: the plugin it names, the words after it and the options. */
export type Invocation = Readonly<{ name: string; rest: readonly string[]; sets: readonly string[]; unsets: readonly string[]; replace: boolean; confirm: boolean }>;

/** The inputs of changing a plugin's settings from a command: the command, its invocation, the plan context and the plugin command's dependencies. */
export type ChangeInput = Readonly<{ command: string; call: Invocation; context: PlanContext; deps: PluginCliDependencies }>;

/** The options of writing a plan: the changes the person confirmed, and the base the write answers to. */
export type WriteOptions = { confirmed: readonly string[]; base?: string };

/** A plugin implementation that may name the machine it runs on, which only a Tailscale-style plugin does. */
export type MachineNamed = { machineName?: () => Promise<string | null> };

/** A release step of a plugin the change leaves: it returns the outcome of releasing the plugin. */
export type ReleaseStep = () => StepResult;

/** The inputs of saving a settings edit, or restoring the plugin it released when the save is refused. */
export type SaveOrRestoreInput = Readonly<{ save: () => ReturnType<typeof saveEdit>; plan: Plan; outgoing: Outgoing | null; released: StepResult | null }>;
