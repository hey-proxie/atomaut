/** The files of a host that the fleet and the gate are read from. */
export type FleetPaths = { statePath: string; capturesPath: string; };

/** The files of a host that the readers are built on. */
export type HostFiles = { fleet: FleetPaths; gateRecordPath?: string; };

/** What `hostFiles` is given: the checkout root and where a refusal is printed. */
export type HostFilesInput = { root: string; err: LineSink };

/** Prints one line of the command's output. */
export type LineSink = (line: string) => void;
