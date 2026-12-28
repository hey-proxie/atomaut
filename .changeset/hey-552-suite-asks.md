---
"atomaut": patch
---

The jobserver can serve test suites in the order they ask, each on 3 cores or more, on a host under no pressure (`atomaut budget run --suite`), and it now holds memory for a heavy system service, such as a model server (HEY-552).
