Every `jsdoc/check-param-names` report in the tree is fixed -- 458 across 113 files -- by making each JSDoc `@param` tag match the signature it documents. Three shapes: tags crammed onto one line (comment-parser reads only the first of them) split one per line; stale names renamed to the real parameters in signature order; and destructured parameters and inline-object-type parameters given a root tag plus a dotted tag for every property -- the house style `src/codex-drift.ts` already uses (`@param seams`, `@param seams.skew`, ...). Four duplicate tags went. No behavior changes: every changed line in a source file is a JSDoc comment line. `eslint-suppressions.json` drops the rule's 458 entries; the added tags also emptied 315 `clean-code-book/jsdoc-names-every-parameter` entries, and the five files whose splits had surfaced previously-unparsed typed tags now carry untyped tags, 10 `jsdoc/no-types` entries fewer -- 73,089 instances down to 72,306, nothing grown.

Acceptance:
```bash
npm run typecheck
npm run lint
node -e 'const s = require("./eslint-suppressions.json"); const n = Object.values(s).filter((r) => r["jsdoc/check-param-names"]).length; if (n !== 0) throw new Error("jsdoc/check-param-names entries remain: " + n); console.log("jsdoc/check-param-names: 0 entries")'
```

Mutation: re-cram `stripClaimLabels`'s `@param` line in `src/close-rows-for-merged-pr.ts` to its HEAD form (`@param {number} n @param {string[]} labels @param {string} repo`) and `npm run lint` fails -- the block's report is unsuppressed, and the file's no-types and names-every-parameter actual counts pass their pruned budgets, for which ESLint reports the file's whole debt under those rules; delete the root `@param pstoreIds` tag in `src/crash-recover.ts` and lint fails on `jsdoc/check-param-names` too -- its dotted tags' path declaration then "appears before any real parameter".

Consumer-declaration: none -- no host file key or contract changes; the tool's behaviour is unchanged, only its JSDoc tags.