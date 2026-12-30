/** A tree's `node_modules`, linked into from the clone's, with the tree's own source link to make. */
export type OwnSourceLink = { target: string | null; modules: string; name: string; };
