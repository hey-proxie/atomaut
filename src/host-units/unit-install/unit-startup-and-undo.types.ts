import type { rmSync, writeFileSync } from "node:fs";

import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { LineSink } from "./unit-node.types.ts";

/** The seams a pass starts its units with: the shipped and installed directories, the manager's command, and where lines are said. */
export type StartupSeams = ShippedDependencies & { installedDir: string; systemctl: (commandArguments: string[]) => string; out?: LineSink; };

/** The seams of the reload after a pass: the start seams, and the writer and remover the undo uses. */
export type ReloadSeams = StartupSeams & { write: typeof writeFileSync; rm: typeof rmSync; };

/** The seams one unit is started with: the shipped and installed directories and the manager's command. */
export type UnitStartSeams = ShippedDependencies & { installedDir: string; systemctl: (commandArguments: string[]) => string; };

/** The seams an undo of a failed pass is made with: the installed directory, and the writer and remover of a unit's file. */
export type UndoSeams = { installedDir: string; write: typeof writeFileSync; rm: typeof rmSync };

/** A socket that could not be handed over, and why. */
export type SocketFailure = Readonly<{ socket: string; reason: string }>;

/** Asks the manager one thing, and gives what it printed. */
export type SystemctlCall = (commandArguments: string[]) => string;

/** What a pass knows of the sockets it starts. */
export type SocketWrites = Readonly<{
  /** The sockets whose text the pass replaced. */
  changedSockets: readonly string[];
  /** The units an unattended pass installed for the first time, or nothing for a person's install, which enables every service. */
  unattendedFresh?: readonly string[];
}>;
