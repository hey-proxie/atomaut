/** The programs a pool would start, none of them started: each answers as it did in the pool's tests, where there is no repository and no fleet client. */
import { FleetClientAbsentError } from "../../fleet-boxes/read.ts";
import { gitStandIn } from "./git-stand-in.test.support.ts";

/** The deps of a pool that start programs on a machine, as stand-ins; a test that needs one to answer names it after spreading these. */
export const programStandIns = () => ({
  git: gitStandIn(),
  agentOrgVersion: (): string | null => null,
  originRun: async () => ({ status: 128, stdout: "" }),
  fleetStatus: async (): Promise<string> => { throw new FleetClientAbsentError("fleet is not on this host"); },
  fleetTrial: async (): Promise<string> => { throw new FleetClientAbsentError("fleet is not on this host"); },
});
