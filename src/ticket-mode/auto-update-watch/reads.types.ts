// @ts-check
/** The types of the auto-update reader: the seams the watch works through, a service manager call, and a machine. */
import type { RunResult, ServiceDeps as ServiceDependencies } from "../../install/service.ts";
import type { StatusFile } from "../../install/update/update-safety.types.ts";

/** How the auto-update stands: it runs (under its old name too, or an update is at work on an unfinished rename), a person turned it off, a rename was cut short and left nothing that runs, it is not registered, it is registered and stopped though nobody disabled it, or its state could not be read. */
export type UpdaterState = "running" | "off" | "cut-short" | "not-registered" | "stopped" | "unknown";

/** What the watch works through: when the instance started (ms), how the auto-update stands, its status file, and its start, which answers why it failed, or null. */
export type AutoUpdateSeams = Readonly<{ startedAt: number; state: () => Promise<UpdaterState>; status: () => StatusFile; start: () => Promise<string | null> }>;

/** A call to the service manager that holds no thread. */
export type Call = (file: "launchctl" | "systemctl", commandArguments: readonly string[]) => Promise<RunResult>;

/** The machine, how its service manager is asked, and whether an update holds its lock now. */
export type Machine = Readonly<{ dependencies: ServiceDependencies; call: Call; isUpdating: () => boolean }>;

/** What `reads.test.ts` says of an updater's schedules: the units that are active, activating or disabled, by name. */
export type Said = Readonly<{ active?: readonly string[]; activating?: readonly string[]; disabled?: readonly string[] }>;

/** A case of a machine's updater state: its files, what it says, and the state it is read as. */
export type ReadCase = { name: string; files: string[]; said: Said; state: UpdaterState };
