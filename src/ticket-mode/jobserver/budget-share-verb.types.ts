import type { BudgetRequest } from "./index.types.ts";
import type { ShareAnswer } from "./index.types.ts";

/** A `budget share` request: the request, with the items `running` a command has under way. */
export type ShareRequest = BudgetRequest & Readonly<{ running: number }>;

/** A board answer that grants the share: the `ok` one of the answers to a share. */
export type GrantedShare = Extract<ShareAnswer, { ok: true }>;
