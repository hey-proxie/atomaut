/** A setting object whose `run` is an instruction: the object as the host file holds it, with its `run` text. */
export type RunCandidate = Record<string, unknown> & { run: string };
