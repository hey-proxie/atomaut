/** A workspace as `herdr workspace list` gives it. */
export type ListedWorkspace = { workspace_id?: unknown; label?: unknown; agent_status?: unknown };

/** An agent as `herdr agent list` gives it, with the workspace it is in. */
export type ListedSeatAgent = { workspace_id?: unknown; name?: unknown; agent_status?: unknown; agent_session?: { value?: unknown } };
