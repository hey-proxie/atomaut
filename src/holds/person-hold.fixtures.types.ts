import type { HoldEvent } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
/** One case of the rule: a timeline at `head`, and who holds the pull request then, or null. `person-hold.ts` and `auto-arm.yml`'s mirror of it are each run against every one. */
export type HoldCase = Readonly<{ name: string; events: readonly HoldEvent[]; head?: string; by: string | null }>;
