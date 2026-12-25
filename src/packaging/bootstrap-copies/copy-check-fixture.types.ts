/** A module as the probes read it: its exports by name. */
export type Module = Record<string, unknown>;

/** The installed toolchain package, as node's resolution finds it from the repository. */
export interface InstalledToolchain {
  /** The version the package's manifest states. */
  version: string;
  /** The folder the package is in. */
  dir: string;
}

/** A declared range, parsed: its operator (empty for an exact version) and its bound's three numbers. */
export interface ParsedRange {
  operator: string;
  want: number[];
}

/** A function of a module, called by name with any arguments. */
export type ModuleFunction = (...arguments_: unknown[]) => unknown;

/** The settings a run in a replaced environment uses. */
export interface ProcessSetup {
  env: Record<string, string>;
}

/** Code run once, giving its result. */
export type EnvironmentRun<T> = () => T;
