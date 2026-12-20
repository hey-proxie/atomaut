---
"atomaut": patch
---

Doctor's "page draws" row no longer fails on the first sidebar click to a section the tab has not read yet (HEY-215). A draw reported as a navigation that showed a skeleton while a read started with nothing kept for it is now reported as a first load, so it counts in the first-load budget; a navigation that showed a skeleton with every read kept still fails the row. The Outcomes page now keeps its default week in the tab, so a later visit draws it at once; a week chosen with `?from=&to=` is still not kept.
