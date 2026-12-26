/** What a spawn of a cloned reviewer records: the options it is spawned with, its environment and its folder. */
export type SpawnedOptions = { options: object; env: unknown; cwd: unknown };

/** A door call a verdict makes: the arguments it is run with and the environment it is run in. */
export type DoorCall = { args: string[]; env: Record<string, string> };

/** The key of a seat, as a test reads it from a clone's seat. */
export type SeatKey = { key: string };
