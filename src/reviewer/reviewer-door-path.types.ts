import type { HostConfig } from "../host/host-config.ts";

/** The options of `reviewerDoorPath`: the host the home is read from, and the reviewer's bin directory when it is not the default. */
export type ReviewerDoorPathOptions = { host?: HostConfig; reviewerBin?: string; };
