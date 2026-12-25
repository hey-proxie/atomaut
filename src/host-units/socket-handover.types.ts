import type { SystemctlCall } from "./unit-startup-and-undo.types.ts";

/** What a handover is given. */
export type HandoverDependencies = Readonly<{
  systemctl: SystemctlCall;
  out: (line: string) => void;
  /** Whether the pass replaced the socket's text, which a socket that already listens takes only when restarted. */
  changed: boolean;
  /** Whether a service that is installed and not enabled stays so, and its socket with it: the unattended pass's rule, since somebody stopped it. */
  keepStopped: boolean;
  /** The units the pass installed for the first time: nobody has stopped one of those. */
  fresh: readonly string[];
}>;

/** A socket, its service, and which of the two is on as the handover begins. */
export type Handover = Readonly<{ socket: string; service: string; listening: boolean; running: boolean }>;

/** What the port is taken through: the manager, and where that is said. */
export type TakenPortSeams = Pick<HandoverDependencies, "systemctl" | "out">;

/** The units a fake manager has enabled and active, by name. */
export type ManagedUnits = { enabled: Set<string>; active: Set<string> };

/** How a fake manager begins: the units it has enabled and active, and the command it refuses. */
export type ManagerStart = { enabled?: string[]; active?: string[]; failing?: string };

/** Where a fake manager records what it is told: its units, the commands it was given in order, and the command it refuses. */
export type ManagerChanges = { units: ManagedUnits; changes: string[]; failing: string };
