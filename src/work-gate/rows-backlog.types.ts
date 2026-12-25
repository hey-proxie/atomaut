/** One order from the aged-backlog check: the session asked, the cause, the subject row, and the prompt. */
export type AgedBacklogOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The inputs of one aged-backlog order: the row, how long it has sat, its place in the list, and the named list of aged rows. */
export type AgedOrderInput = { row: any; ageMs: number; index: number; named: string[] };

/** The inputs of one backlog order: the session it goes to, the row, and every row that owner has to decide on. */
export type BacklogOrderInput = { name: string; row: any; mine: any[] };

/** The other actionable rows of one owner, named beside the row an order is about. */
export type AlsoOwnedInput = { others: any[]; current: any };

/** The inputs of the chairman reminder order: the rows waiting on the chairman, and the UTC day the reminder is for. */
export type ChairmanOrderInput = { chairmanBlocked: any[]; day: number };

/** The chairman reminder's window: the UTC day it is open in. */
export type ChairmanWindow = { day: number; };

/** A row an engineer may take but cannot claim, with its owner and the reason it is blocked. */
export type BlockedShelfRow = { number: number; owner: string | null; reason: string; };

/** The shelf's reading that the empty-shelf order is made from. */
export type EmptyShelfState = { offerable: any[]; blocked: BlockedShelfRow[]; promotable: number; key?: string; };

/** The inputs of the reason the shelf is empty: how many rows belong to a lane, and the unlaned rows that are blocked. */
export type EmptyShelfWhyInput = { laned: number; poolBlocked: BlockedShelfRow[] };

/** The inputs of the empty-shelf order: the count of promotable rows, the tracker's key, the reason, and the unlaned blocked rows. */
export type EmptyShelfOrderInput = { promotable: number; key: string | undefined; why: string; poolBlocked: BlockedShelfRow[] };

/** The inputs of the empty-shelf prompt: the reason, the count of promotable rows, and the unlaned blocked rows. */
export type EmptyShelfPromptInput = { why: string; promotable: number; poolBlocked: BlockedShelfRow[] };
