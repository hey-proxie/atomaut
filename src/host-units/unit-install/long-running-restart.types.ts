import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/** What the restart is given: the host, where the units are installed, and the seams that read the manager and `/proc` or change the manager's state. */
export type RestartDependencies = Readonly<{
  host: HostConfig;
  env: NodeJS.ProcessEnv;
  prefix: string;
  installedDir: string;
  /** Changes the manager's state (`try-restart`). */
  systemctl: (commandArguments: string[]) => string;
  /** Only reads it (`show`). */
  systemctlRead: (commandArguments: string[]) => string;
  /** Where the process `pid` runs: the target of `/proc/<pid>/cwd`. */
  cwdOf?: (pid: number) => string;
  realpath?: (path: string) => string;
  exists?: (path: string) => boolean;
  out?: (line: string) => void;
  err?: (line: string) => void;
}>;

/** The options of the test rig: whether its host names the tool (`withoutTool` says it names none), whether an installed tool is linked, the units installed, and the units that cannot be read. */
export type Rig = { withoutTool?: boolean; linked?: boolean; installed?: string[]; unreadable?: string[] };

/** The options of one pass of the test rig: what `systemctl show` answers per unit, and what `/proc/<pid>/cwd` answers per pid. */
export type RestartPassOptions = { mainPid?: Record<string, number>; cwdOf?: (pid: number) => string; };
