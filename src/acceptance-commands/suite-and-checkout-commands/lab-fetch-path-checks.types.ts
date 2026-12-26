/** The seams of the lab fetch rule: the playbook the fetch's paths are checked against, so the rule can be checked without the file. */
export type LabFetchDependencies = { playbook?: string; };

/** A read of the lab's path for an artifact the same Acceptance fetches, with the path the fetch writes and the command that reads it. */
export type LabFetchPathHit = { artifact: string; labPath: string; localPath: string; command: string; };

/** An artifact a `lab:fetch` names, and the `out` name that fetch writes it under. */
export type LabFetchArtifact = { artifact: string; out: string; };

/** A `lab:fetch` invocation: the artifact it fetches, its `out` name, and the command line that carries them. */
export type LabFetchInvocation = { artifact: string; out: string; command: string; };
