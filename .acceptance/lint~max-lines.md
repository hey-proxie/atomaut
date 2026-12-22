The mechanical phase of the `max-lines` burndown splits 140 oversized files -- 100 source, 40 test -- into modules of at most 500 lines, dropping the rule's reports from 197 to 57. Each split moves a file's declarations into new modules beside it; the original keeps its surface by re-exporting what moved, or its consumers are rewritten to the new module, so every importer still resolves and nothing behaves differently. What remains is the 56 reports the follow-up manual pass will take down by hand, plus `src/row-claim.ts` (3,731 lines), deferred: it is one coherent claim-reading pipeline, and dividing it is a redesign, not a split.

A moved declaration re-files its debt rule-for-rule into its new module. Two things depart from that. The splits carry each moved declaration's docs in the `export /** doc */ const` position, and `clean-code-book/jsdoc-names-every-parameter` reports a doc sitting in the standard position before `export` but not one after it, so the rule's count falls by 373 -- the doc text is unchanged, comment repositioning rather than documentation debt removed. And the only instances the tree gains are inside the test-support modules the test splits add: `max-lines-per-function` by 74 and `clean-code-book/ai-no-placeholder-values` by 2, the support modules' placeholder constant, which the AI plugin's test-file exemption does not recognize on a `.test.support.ts` name. No file that `main` already had grew any rule.

`eslint-suppressions.json` goes 65,983 instances down to 65,535. The four tree scanners the support modules forced -- the `TEST_FILE` patterns of `gh-call-inventory` and `state-dir-spelled`, `boundary`'s `isSource`, and `no-project-names`'s `sourceFiles` -- now also read `*.test.support*.ts`, and `eslint.config.ts`'s blocking-call ban ignores them too, so the new modules are scanned like any other test file.

Acceptance:
```bash
npm run typecheck
npm run lint
node -e 'const s = require("./eslint-suppressions.json"); const e = Object.entries(s).filter(([, r]) => r["max-lines"]); if (e.length !== 57) throw new Error("expected 57 max-lines entries, got " + e.length); if (!s["src/row-claim.ts"] || !s["src/row-claim.ts"]["max-lines"]) throw new Error("src/row-claim.ts is not deferred"); console.log("max-lines: 57 entries; src/row-claim.ts deferred")'
```

Mutation: narrow the `TEST_FILE` pattern in `src/packaging/gh-call-inventory.ts` back to `/\.test\.(?:ts|mjs)$/`, and `gh-call-inventory.test.ts` fails its assertion that every non-test file spawning the command is listed and the reading is not vacuous, flagging `src/packaging/gh-identity-declared.test.support.ts`; restore the pattern and the file passes 12 of 12.

Consumer-declaration: none -- the splits re-export their former surface or rewrite the consumers to the new modules; no host file key or contract changes, and the tool's behaviour is unchanged.