import type { HostConfig } from "../host/host-config.ts";

/** The `gh` config directory of a role's login, given the host it runs on. */
export type AccountDirectoryOf = (host: HostConfig) => string;
