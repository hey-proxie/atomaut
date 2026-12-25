/**
 * Types of `wiring.ts`: what the production wiring reads from this machine, the view of the listener's note it prunes by, the host file's pin, and the stand-ins herdr's wiring takes.
 */
import type { HerdrRun } from "../herdr/herdr-program.types.ts";
import type { PluginActionRun } from "../herdr/herdr-program.types.ts";
import type { ServiceDeps as ServiceDependencies } from "../service.ts";
import type { TicketSettings } from "../../ticket-mode/settings/settings.ts";

/** What the wiring reads from this machine: the home folder, the service manager, and the host's ticket settings. */
export type WiringFacts = Readonly<{ home: string; services: ServiceDependencies; settings: TicketSettings | null }>;

/** Where the listener's note is read from: its state, the time, and whether a process id is alive. */
export type ListenerNoteView = Readonly<{ state: string; now: number; alive: (pid: number) => boolean }>;

/** The part of the host file that pins a release: its `toolVersion`, as read, which may be anything. */
export type HostFilePin = { toolVersion?: unknown };

/** The stand-ins a test hands the herdr wiring: herdr itself, git's tag listing and a plugin's own step. */
export type HerdrSeams = Readonly<{ herdr?: HerdrRun; remoteTags?: (repository: string) => string; pluginAction?: PluginActionRun }>;
