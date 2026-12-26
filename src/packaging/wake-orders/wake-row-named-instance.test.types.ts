/** The outcome of asking for a spawnable role: a refusal, or the role it may start. */
export type SpawnableRoleOutcome = { refusal?: string; role?: string };
/** The outcome of asking for a spawnable role that is refused, with the reason it gave. */
export type SpawnRefusalOutcome = { refusal?: string };
/** The role a spawn was given, once it is allowed to start. */
export type SpawnedRole = { role: string };
