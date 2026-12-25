import type { Filed } from "./tracker-writes.types.ts";

/** Reads the ticket filed under an id, or null when Linear holds none there. */
export type FiledReader = () => Promise<Filed | null>;

/** Linear's answer to a project lookup by name: the projects it holds under that name. */
export type ProjectsLookup = { projects: { nodes: { id: string }[] } };
