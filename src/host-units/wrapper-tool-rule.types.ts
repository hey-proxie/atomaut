import type { HostConfig } from "../host/host-config.ts";

/** What the rule judges: the host the wrapper is rendered from, the file that declares it, where the wrapper goes and the folder this process runs from. */
export type WrapperToolRuleInput = Readonly<{ host: Readonly<HostConfig>; hostFile: string; target: string; runsFrom: string }>;
