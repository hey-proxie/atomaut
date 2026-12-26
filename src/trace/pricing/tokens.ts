/** A turn's usage, split as it is priced, moved to `src/ticket-mode/outcomes/tokens.ts` (ADR 0019 step 3), a leaf that ticket mode reads without row mode. This re-exports every export of it, so the trace's readers keep their imports. */
export { tokensOf } from "../../ticket-mode/outcomes/tokens.ts";
export type { Tokens } from "../../ticket-mode/outcomes/index.types.ts";
