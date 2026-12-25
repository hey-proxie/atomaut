// @ts-check

/**
 * A PRELOAD (`node --import=./src/lib/crash-exit.ts <entry>`): an uncaught exception ends the process with `CRASH_EXIT`, not `1`.
 * It installs its handler on import, so nothing else imports it: `work-tick.mjs` carries its own `EXIT.CRASH`, and `work-tick-crash-exit.test.ts`
 * pins that the two agree. Importing it into a test runner would turn that runner's own uncaught exceptions into exit `70`.
 * Installing a handler removes node's own report of the throw, so the handler writes it: a crash that exits `70` and says nothing is worse than `1`.
 * It is a preload and not a `try/catch` in `main()`, because a throw at import time comes before `main()` exists.
 */

/**
 * `EX_SOFTWARE`. Declared in the contract that reads it: `EXIT.CRASH` in `work-tick.mjs`. `1` is taken by the org's contracts (`work-tick` and `wake`
 * exit `1` for ATTENTION, `work-gate` for "found work"), and the unit's `SuccessExitStatus=0 1 2` journalled a tick that died at import as `Finished`;
 * `70` is in none of them, so a crash is the one exit nothing reads as a result.
 */
const CRASH_EXIT = 70;

process.on("uncaughtException", (error) => {
  process.stderr.write(`CRASH (exit ${CRASH_EXIT}): ${Error.isError(error) ? error.stack ?? error.message : String(error)}\n`);
  process.exit(CRASH_EXIT);
});
