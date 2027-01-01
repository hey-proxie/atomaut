/** The allowances of the place pull requests live, as a code host reads them (code host contract 5.20, HEY-692). */

/** How a pull request is forgotten: `fromEvent` says an event named it. */
export type RefreshOptions = Readonly<{ fromEvent?: boolean }>;

/** One hourly allowance an App has. */
export type AllowancePool = "graphql" | "rest";

/** One App whose allowances are read: its name, the variables a call is made with to be made as it, and which of its allowances to ask. */
export type AllowanceAccount = Readonly<{ app: string; env: Readonly<Record<string, string>>; pools: readonly AllowancePool[] }>;

/** What is left of one allowance of one App, or `left` null when it could not be read. `resetsAt` is in ms since the epoch. */
export type AllowanceReading = Readonly<{ app: string; pool: AllowancePool }> & (Readonly<{ left: number; limit: number; resetsAt: number }> | Readonly<{ left: null }>);
