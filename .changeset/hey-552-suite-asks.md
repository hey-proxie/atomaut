---
"atomaut": patch
---

The jobserver can serve test suites in the order they ask, each on 3 cores or more, on a host under no pressure (`atomaut budget run --suite`), and it now holds memory and one core for a heavy system service, such as a model server (HEY-552).

A later suite that fits what the first in line cannot use now starts, for up to 5 minutes. No cores are kept for a run short of memory that no running lease would free. A booking for several jobs no longer multiplies a figure for one job past the worst peak seen with as many jobs or more.
