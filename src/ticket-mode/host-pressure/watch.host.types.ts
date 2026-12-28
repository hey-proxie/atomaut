import type { ChildProcess } from "node:child_process";

import type { CommandStopped } from "./watch.types.ts";

/** A stand-in command: the shell it runs under. */
export type StandIn = { shell: string };

/** A started scope: its child process and the directory it works in. */
export type StartedScope = { child: ChildProcess; dir: string };

/** Whether the condition a wait is for still holds, now or once settled. */
export type Condition = () => boolean | Promise<boolean>;

/** A command stop the board told a run about: its unit and the body. */
export type StopTold = { unit: string; body: CommandStopped };
