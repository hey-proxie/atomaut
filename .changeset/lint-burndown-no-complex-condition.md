---
"atomaut": patch
---

Every `clean-code-book/no-complex-condition` violation in the tree is fixed -- 143 reports across 115 files -- by naming the compound test instead of writing it inline: a hoisted `const` where the condition is a plain `if`, a named predicate below its caller where it is embedded or the function is at the line cap. No behavior changes; `eslint-suppressions.json` drops the rule's 143 entries and nothing else.