import type * as HostConfig from "../host/host-config.ts";
import type * as SeatLaunch from "../ticket-mode/liaison/seat-launch.ts";
import type * as WorkerProfile from "../worker-profile.ts";

/**
 * The modules the launch flags are read from, each kept once it is imported. They are imported by path, which nothing checks,
 * so their types are the modules' own: a member that is renamed there no longer compiles here.
 */
export type LaunchModules = {
  seatLaunch?: Pick<typeof SeatLaunch, "seatStartFlags">;
  profile?: Pick<typeof WorkerProfile, "agentArguments" | "AUTOCOMPACT_WINDOW_TOKENS" | "HAIKU_AUTOCOMPACT_WINDOW_TOKENS">;
  hostConfig?: Pick<typeof HostConfig, "hostConfigPath">;
};
