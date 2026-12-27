/** Reads a file's text by its path; throws when the file cannot be read. */
/**
 * `detail` is one line: for `unknown` it is WHY, for `tripped` the numbers. `firstTrippedAt` is epoch ms; a tripped reading whose own source carries no time leaves it out, as a reading with no trip (`clear`, `unknown`) does.
 */
export type Reading = { signal: string, status: "tripped" | "clear" | "unknown", detail: string, firstTrippedAt?: number, discriminator?: string, prompt?: string,
  /** agent-org#887: TRIPPED and raised as an incident only -- `orgHealthOrders` makes no order of it, so `ceo` is not woken by it (a first failed release, until a second follows) */
  incidentOnly?: true };
