---
"atomaut": patch
---

Every `max-depth` violation in the tree is fixed -- 408 reports across 214 files -- by flattening nesting without behavior changes: collecting loops become `forEach` callbacks (the rule resets depth at every function boundary), blocks that must exit the whole function move into named helpers beside their caller returning the outcome, the reason, or an absent-versus-unreadable sentinel, and a few assignments become `??` or ternaries. `eslint-suppressions.json` drops all 214 of the rule's entries and prunes the stale counts the flattening left, 71,387 instances down to 70,853, nothing grown. No behavior changes.