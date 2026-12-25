/** A spawn as the herdr start command carries it: the arguments, and the model profile the worker runs with. */
export type SpawnedInvocation = { args: string[]; profile: { kind: string; model: string; effort: string } };

/** The live sessions of sessions.json as the spare-family test reads them: each name, role, brief, spare mark and family. */
export type LiveSessionsFile = { live: { name: string; role: string; brief: string | null; spare?: boolean; family?: { prefix: string; from: number } }[] };
