import type { HostConfig } from "../../host/host-config.types.ts";

/** A place a line of text is said to: the logger the install reports through. */
export type LineSink = (line: string) => void;

export type UnitNodeDependencies = { host?: HostConfig, node?: string, out?: (line: string) => void };

/** The options of the test host: the directory a `node` is declared in outside the home, when there is one. */
export type BareHostOptions = { binDir?: string };

/** A call to the service manager, which answers the output of the command it is given. */
export type ManagerCall = (commandArguments: string[]) => string;
