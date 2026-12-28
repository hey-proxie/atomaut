---
"atomaut": patch
---

`pr:open` reads a pull request's head and another repository's branch head past the `gh` read cache, so `pr:open edit` right after a push is no longer refused (HEY-540).
