import type { Systemctl } from "./readers/gate-unit.types.ts";
import type { Github } from "./readers/repository.types.ts";

/** The options of `createReaders`: what the readers are bound to. */
export type ReadersOptions = {
  github: Github; repo: string; stateDir: string; fleetStatePath: string; fleetDriftPath: string; unit: string | undefined; systemctl: Systemctl; completionPath: string; ledgerPath?: string;
};
