import type { HostConfig } from "../../host/host-config.ts";

/** Reads the host this process runs on: the host's configuration, or a refusal to read it. */
export type HostConfigReader = () => Readonly<HostConfig>;
