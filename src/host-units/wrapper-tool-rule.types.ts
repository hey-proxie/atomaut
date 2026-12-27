import type { HostConfig } from "../host/host-config.ts";

/** What the rule judges: the host the wrapper is rendered from, the file that declares it, where the wrapper goes (null when a whole install is asked about) and the folder this process runs from. */
export type WrapperToolRuleInput = Readonly<{ host: Readonly<HostConfig>; hostFile: string; target: string | null; runsFrom: string }>;
