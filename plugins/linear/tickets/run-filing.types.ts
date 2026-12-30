import type { Filed, Team } from "./tracker-writes.types.ts";

/** Reads the ticket filed under an id, or null when Linear holds none there. */
export type FiledReader = () => Promise<Filed | null>;

/** Linear's answer to a project lookup by name: the projects it holds under that name. */
export type ProjectsLookup = { projects: { nodes: { id: string }[] } };

/** The label names a ticket gives, and the team it is filed in. */
export type LabelsSearch = Readonly<{ names: readonly string[]; team: Team }>;

/** The ids of the labels found, and the names of those the team lacks. */
export type FoundLabels = Readonly<{ ids: string[]; leftOut: string[] }>;
