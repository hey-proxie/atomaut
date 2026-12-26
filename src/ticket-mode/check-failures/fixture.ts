// @ts-check
/** module: lines of hey-proxie/atomaut job 160602881870 (`suite (3)` of #2895), with their timestamps and colour codes: no test failed, and the job ended on the error of its global teardown */
/** The escape character that colours a log line. */
const ESCAPE = "\u{1B}";

export const TEARDOWN_JOB_LOG = [
  `2026-12-26T12:05:03.8496606Z  ${ESCAPE}[1m${ESCAPE}[32m✓${ESCAPE}[39m${ESCAPE}[22m ${ESCAPE}[90msrc/failures/${ESCAPE}[39m${ESCAPE}[36mclass-match.test.ts${ESCAPE}[39m ${ESCAPE}[90m(31)${ESCAPE}[39m`,
  `2026-12-26T12:06:14.9565737Z   ${ESCAPE}[33m✓${ESCAPE}[39m FAILS a provider that declares conversation and cannot poll, or whose poll ignores an aborted signal${ESCAPE}[90m (1.00s)${ESCAPE}[39m`,
  `2026-12-26T12:06:56.5378133Z   ${ESCAPE}[33m✓${ESCAPE}[39m a run in which a test FAILS still names the leaker and still removes the run root${ESCAPE}[90m (1.30s)${ESCAPE}[39m`,
  `2026-12-26T12:07:58.8595497Z ${ESCAPE}[90m Test Files${ESCAPE}[39m ${ESCAPE}[1m${ESCAPE}[32m703 passed${ESCAPE}[39m${ESCAPE}[22m${ESCAPE}[2m | ${ESCAPE}[22m${ESCAPE}[33m3 skipped${ESCAPE}[39m${ESCAPE}[90m (706)${ESCAPE}[39m`,
  `2026-12-26T12:07:58.8616357Z ${ESCAPE}[90m      Tests${ESCAPE}[39m ${ESCAPE}[1m${ESCAPE}[32m7157 passed${ESCAPE}[39m${ESCAPE}[22m${ESCAPE}[2m | ${ESCAPE}[22m${ESCAPE}[33m49 skipped${ESCAPE}[39m${ESCAPE}[90m (7206)${ESCAPE}[39m`,
  `2026-12-26T12:07:59.1605104Z ## Slowest test cases`,
  `2026-12-26T12:07:59.1609243Z | HEY-280: a run killed after any call to the service manager is finished by the next, always in the same state                                                                                                | src/install/update/update-from-own-unit.e2e.test.ts          | 25.22s |`,
  `2026-12-26T12:07:59.1610919Z | each mutant breaks exactly the cases that guard its place, and the cases pass on the real door                                                                                                               | src/packaging/door/door-refuses-stale-head.test.ts           | 23.21s |`,
  `2026-12-26T12:07:59.1613717Z | #1401 POPULATION CONTROL: named seams from the enumeration are classified as it found them                                                                                                                   | src/packaging/live-default-seams/live-default-seams.test.ts  | 22.75s |`,
  `2026-12-26T12:07:59.1616964Z | every program of the command table that handles a piece of work does something when it is started                                                                                                            | src/packaging/programs-start/programs-start-work.e2e.test.ts | 21.96s |`,
  `2026-12-26T12:07:59.2259142Z ${ESCAPE}[31mError during global teardown: Error: test-spawn-limit: a unit test starts no program and a *.e2e.test.ts at most 50, or the file's number in spawn-limits.baseline.json:`,
  `2026-12-26T12:07:59.2262493Z   src/ticket-mode/board-server/serve-ticket-only-gate.e2e.test.ts started 66 programs, and its limit is 50 (most: gh 25, node 17, systemctl 12, herdr 6). Start fewer: stand in for the program in the test's own process, and keep one real start.`,
  `2026-12-26T12:07:59.2263777Z     at judgeRun (/home/runner/work/atomaut/atomaut/src/test-host/test-spawn-limit.ts:77:34)`,
  `2026-12-26T12:07:59.2264417Z     at /home/runner/work/atomaut/atomaut/src/test-host/test-spawn-limit.ts:69:16`,
  `2026-12-26T12:07:59.2265208Z     at runGlobalTeardown (file:///home/runner/work/atomaut/atomaut/node_modules/@rstest/core/dist/globalSetupWorker.js:120:15)`,
  `2026-12-26T12:07:59.2266164Z     at process.<anonymous> (file:///home/runner/work/atomaut/atomaut/node_modules/@rstest/core/dist/globalSetupWorker.js:103:34)`,
  `2026-12-26T12:07:59.2266776Z     at process.emit (node:events:514:28)`,
  `2026-12-26T12:07:59.2267233Z     at emit (node:internal/child_process:989:14)`,
  `2026-12-26T12:07:59.2267853Z     at processTicksAndRejections (node:internal/process/task_queues:91:21)${ESCAPE}[39m`,
  `2026-12-26T12:07:59.6640866Z ##[error]Process completed with exit code 1.`,
  `2026-12-26T12:07:59.6737715Z ##[group]Run actions/upload-artifact@v7`,
].join("\n");
