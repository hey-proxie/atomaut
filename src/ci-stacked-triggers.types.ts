export type Triggers = Record<string, { branches?: string[]; types?: string[] } | null>;

export type Concurrency = { group?: string; "cancel-in-progress"?: string | boolean };

export type Job = { if?: string };
