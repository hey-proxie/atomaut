---
"atomaut": patch
---

Every `jsdoc/no-types` violation in the tree is fixed -- 4,178 reports across 252 files -- by stripping the type from each JSDoc tag and keeping the words: destructured and inline-type parameters gain nested dotted `@param bundle.prop` tags under their bundle tag, a description comes from the doc's own prose where it has one, and the single-line docs the rule reports are expanded with the primary tag keeping the rest of its line verbatim. Comments only -- the leaf-token stream of every changed file is identical to before -- and `eslint-suppressions.json` drops all 252 of the rule's entries plus the 7 stale `jsdoc-names-every-parameter` entries the nested tags cleared, 70,840 instances down to 66,009, nothing grown. No behavior changes.