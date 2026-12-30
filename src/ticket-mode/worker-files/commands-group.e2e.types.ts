/** How the group script is run: over which cgroup file, with a `commands` group or none, with which `NODE_OPTIONS` and in which shell. */
export type GroupRun = Readonly<{ cgroup?: string; hasGroups?: boolean; nodeOptions?: string; shell?: string }>;
