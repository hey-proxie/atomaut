import type { LineSink } from "./unit-node.types.ts";
import type { ShippedDeps } from "./shipped-unit-texts-and-declarations.ts";
import type { rmSync, writeFileSync } from "node:fs";

/** The seams a pass starts its units with: the shipped and installed directories, the manager's command, and where lines are said. */
export type StartupSeams = ShippedDeps & { installedDir: string; systemctl: (commandArguments: string[]) => string; out?: LineSink; };

/** The seams of the reload after a pass: the start seams, and the writer and remover the undo uses. */
export type ReloadSeams = StartupSeams & { write: typeof writeFileSync; rm: typeof rmSync; };

/** The seams one unit is started with: the shipped and installed directories and the manager's command. */
export type UnitStartSeams = ShippedDeps & { installedDir: string; systemctl: (commandArguments: string[]) => string; };

/** The seams an undo of a failed pass is made with: the installed directory, and the writer and remover of a unit's file. */
export type UndoSeams = { installedDir: string; write: typeof writeFileSync; rm: typeof rmSync };
