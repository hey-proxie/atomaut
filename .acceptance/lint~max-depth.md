Every `max-depth` report in the tree is fixed -- 408 across 214 files -- by flattening the nesting without changing behavior. Collecting loops whose bodies only push into closure state became `forEach` callbacks, which reset the rule's depth at the function boundary and turn `continue` into `return`; loops whose body must abort the whole function kept a `for` or gained a thrown sentinel caught outside, so a refused read still stops at the same call; blocks that had to exit the function moved into named helpers beside their caller, returning the outcome, the reason string, or a sentinel that keeps "absent" distinct from "unreadable"; and nested if/else assignments became `??` or ternaries. The side-effect order is preserved exactly in every decomposition; no behavior changes.

`eslint-suppressions.json` drops the rule's 214 entries -- all 408 instances -- and prunes the stale counts the flattening left on other rules: 71,387 instances down to 70,853, 229 entries gone, 96 counts lower, nothing grown.

Acceptance:
```bash
npm run typecheck
npm run lint
node -e 'const s = require("./eslint-suppressions.json"); const e = Object.entries(s).filter(([, r]) => r["max-depth"]); if (e.length !== 0) throw new Error("expected no max-depth entries: " + JSON.stringify(e)); console.log("max-depth: 0 entries")'
```

Mutation: flip the ENOENT comparison in `noteLedger` (`src/work-gate/causes/org-health-github-incident.ts`) from `!==` to `===`, and `src/packaging/gh-author-fallback.test.ts` fails -- 1 of its 15, the `#1666` test that a ledger nobody wrote is no calls while one that cannot be read is UNREAD: with the flip a missing ledger reads as UNREAD and a refused one is skipped as absent; restore the `!==`, and the file passes again, 15 of 15.

Consumer-declaration: none -- no host file key or contract changes; the tool's behaviour is unchanged, only the shape of its functions.