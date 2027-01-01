/** How the group script is run: over which cgroup file, with a `commands` group or none, with which `NODE_OPTIONS`, in which shell, and whether that shell has `noclobber` set. */
export type GroupRun = Readonly<{ cgroup?: string; hasGroups?: boolean; nodeOptions?: string; shell?: string; isNoClobber?: boolean; hasBare?: boolean }>;
