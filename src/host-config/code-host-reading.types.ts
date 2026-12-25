/** One workspace a lead is written to: its id, and the role it plays. */
export type LeadsWorkspace = { id: string, role: string };

/** The directories and leads' settings of the code host's block, as they are read. */
export type GhDirectories = { workers: string, leads: string, leadsHeader: string[], leadsWorkspaces: LeadsWorkspace[] };

/** One entry of the leads' workspaces as written, with its index in the list and the path to the block, for refusals. */
export type LeadsWorkspaceEntry = { entry: unknown; index: number; at: string; source: string; };
