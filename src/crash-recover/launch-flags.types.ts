import type * as hostConfig from "../host/host-config.ts";
import type * as seatLaunch from "../ticket-mode/liaison/seat-launch.ts";
import type * as workerProfile from "../worker-profile.ts";

/**
 * What the launch flags read of the tool's `worker-profile.ts`. `agentArgs` is the name the code calls: the module exports that function as `agentArguments`, so a one-shot agent's flags
 * cannot be read from a checkout that has only the new name.
 */
export type LaunchProfileModule = Pick<typeof workerProfile, "AUTOCOMPACT_WINDOW_TOKENS" | "HAIKU_AUTOCOMPACT_WINDOW_TOKENS"> & {
  agentArgs: typeof workerProfile.agentArguments;
};

/** The modules the launch flags are read from, each kept once it is imported. */
export type LaunchModules = { seatLaunch?: typeof seatLaunch; profile?: LaunchProfileModule; hostConfig?: typeof hostConfig };
