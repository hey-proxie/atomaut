---
"atomaut": patch
---

Every `jsdoc/check-param-names` violation in the tree is fixed -- 458 reports across 113 files -- by matching each JSDoc `@param` tag to the signature it documents: one tag per line where they were crammed, the real parameter names in signature order, and a root plus dotted property tags for destructured and inline-object-type parameters. No behavior changes; `eslint-suppressions.json` drops the rule's 458 entries, and the added tags empty 325 further entries of `jsdoc-names-every-parameter` and `jsdoc/no-types`. Nothing grows.