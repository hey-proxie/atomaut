---
"atomaut": patch
---

A worker whose repeated wait is already past its deadline at its first reading is now prompted (HEY-233). A failed CI run rerun and declared again under the same ID, with `until` already gone, was marked woken without a prompt and later stalled as `waited past`; the board now sends the late prompt and logs its `wake` event.
