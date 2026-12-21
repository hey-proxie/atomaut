Every `complexity` report in the tree but one is fixed -- 255 across 182 files -- by decomposing each function that reported above the fifteen into named helpers placed beside their caller: guard and priority ladders into rung helpers returning `T | undefined`, single expressions into named ones, big return-object builds into order-builders taking a `Readonly` bundle, closures and bundle params where a narrowed value had to survive into a helper, nested arrows and top-level promotion where the rule's callee tracking demanded it. The side-effect order is preserved exactly in every decomposition; no behavior changes. The one left is `briefText` in `src/ticket-mode/worker-files.ts` (complexity 32): its signature carries 17 destructured parameter defaults, which count past the cap before a single body operator, and its call sites pass partial objects -- fixing it is a signature change, not a decomposition, and it is deferred to a follow-up ticket.

The branch's earlier extraction of the restart-prompt and idle-watch phases grew `src/ticket-mode/pool-resume.ts` past the 500-line `max-lines` cap; seven of its whole-body `try`/`catch` functions and block arrows are compressed back under the cap (497 lines), every rule count in the file unchanged.

`eslint-suppressions.json` drops 255 of the rule's 256 entries and prunes the stale counts the decompositions and repairs left -- 72,306 instances down to 71,397, nothing grown.

Acceptance:
```bash
npm run typecheck
npm run lint
node -e 'const s = require("./eslint-suppressions.json"); const e = Object.entries(s).filter(([, r]) => r.complexity); if (e.length !== 1 || e[0][0] !== "src/ticket-mode/worker-files.ts" || e[0][1].complexity.count !== 1) throw new Error("expected exactly one complexity entry, worker-files at 1: " + JSON.stringify(e)); console.log("complexity: 1 entry, src/ticket-mode/worker-files.ts at 1")'
```

Mutation: flip the `idleMinutes < HOLDER_IDLE_MINUTES` comparison in `holderIdle` (`src/pr-hold-state.ts`) to `>`, and `src/pr-hold.test.ts` fails -- 10 of its 20 tests, among them the wake-once test and its control one minute short of 30: the holder is woken a minute early, a wake order emitted where the control expects none; restore the `<`, and the file passes again, 20 of 20.

Consumer-declaration: none -- no host file key or contract changes; the tool's behaviour is unchanged, only the shape of its functions.