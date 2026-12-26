/** The shape `profileFor` returns for a cause it knows: the kind of worker, its model and effort, and why. */
export type Profile = { kind: string; model: string; effort: string; why: string };

/** The shape `profileFor` returns for a cause it refuses, with the reason. */
export type Refusal = { refusal: string };

/** What `spawnInvocation` returns: the arguments the worker is started with, and the profile they came from. */
export type SpawnInvocation = { args: string[]; profile: unknown };
