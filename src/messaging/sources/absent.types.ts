import type { Repository } from "./readers/repository.types.ts";

/** Reads a project's file, and throws when it cannot be read. */
export type ProjectFileRead<T> = () => T;

/** Reads the runs of one workflow, and rejects when GitHub refuses them. */
export type WorkflowRunsRead<T> = () => Promise<T>;

/** A repository, and the file name of one of its workflows. */
export type WorkflowLocation = Repository & { workflow: string; };
