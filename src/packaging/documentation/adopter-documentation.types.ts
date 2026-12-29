import type { Repository } from "../../dora/index.types.ts";

/** A `dora` entry as these cases build it: the reading's repository, with the documents it declares for an adopter. */
export type DocumentedRepository = Repository & { adopterDocs?: string[] };

/** Counts a repository's merged change as the DORA reading does: 1 when the change is counted, 0 when it is not. */
export type ReleaseCounter = (repository: DocumentedRepository, paths: string[]) => number;

/** The repository and the counter one docs-only release assertion reads. */
export type ReleaseCase = { repo: DocumentedRepository; countedFor: ReleaseCounter };
