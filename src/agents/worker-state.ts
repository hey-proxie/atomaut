#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: worker:state -- declare what a worker's turn ended on (waiting-ci | waiting-review | done | blocked), the one thing the gate reads instead of the pane
/**
 * The entry of `worker:state`: the declaration's reading and writing live in `worker-state/`, and the command's own reads (the project declaration, herdr, the host's state directory) are imported inside `main`,
 * because `claim-stall.ts` and the gate import this file for the reading and must not pay for them.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { main } from "../worker-state/command.ts";
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
export { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";
export { DECLARED_STATES } from "../worker-state/declaration-shapes.ts";
export { WORKER_STATE_DIR, declarationPath, readDeclarations, writeDeclaration } from "../worker-state/declaration-store.ts";
export { declarationReading, lastDeliveredTo } from "../worker-state/declaration-reading.ts";
export { BLOCKED_TOLD_FILE, blockedInstruction, blockedToTell, isLimitMenu, isWorkerSession, tellBlocked } from "../worker-state/tell-blocked.ts";
export { closingComment, ghRowLook, resolveBlockedRow, resolveDone } from "../worker-state/row-resolution.ts";
export { applyBlocked, rulingOn } from "../worker-state/blocked-application.ts";
export { parseDeclaration, parseMet, splitArguments } from "../worker-state/declare-parse.ts";
export { main } from "../worker-state/command.ts";
export type { ClaimContext, Declaration, DeclarationReading, DeclaredState, DoneWhenReading, Gh, PrFact, PrRef, Refusal, RowComment, RowFact, RowLook } from "../worker-state/index.types.ts";

/** {@link DEFAULT_ANSWERER} is defined in `decided-by.ts`, a leaf the gate's readers can import without this file; re-exported here for the modules that name it from `worker-state`. */

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  // eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await would make every module that imports this file wait for the command, which only the entry point runs
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`worker:state failed: ${String(error?.message ?? error)}\n`);
    process.exit(2);
  });
}
