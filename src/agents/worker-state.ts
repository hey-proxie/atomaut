// @ts-check
/**
 * The entry of `worker:state`: the declaration's reading and writing live in `worker-state/`, and the command's own reads (the project declaration, herdr, the host's state directory) are imported inside `main`,
 * because `claim-stall.ts` and the gate import this file for the reading and must not pay for them.
 */
export { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
export { applyBlocked, rulingOn } from "../worker-state/blocked-application.ts";
export { main } from "../worker-state/command.ts";
export { lastDeliveredTo } from "../worker-state/declaration-reading.ts";
export { DECLARED_STATES } from "../worker-state/declaration-shapes.ts";
export { declarationPath, readDeclarations, WORKER_STATE_DIR, writeDeclaration } from "../worker-state/declaration-store.ts";
export { parseDeclaration, parseMet, splitArguments } from "../worker-state/declare-parse.ts";
export type { Declaration, DeclarationReading, DeclaredState, DoneWhenReading, Gh, PrRef, Refusal, RowComment, RowFact, RowLook } from "../worker-state/index.types.ts";
export { closingComment, ghRowLook, resolveBlockedRow, resolveDone } from "../worker-state/row-resolution.ts";
export { isWorkerSession } from "../worker-state/tell-blocked.ts";
