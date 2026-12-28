---
"atomaut": patch
---

`atomaut budget` no longer says that a suite slot's holder cannot be read while that holder is only starting its command: an empty `/proc/<pid>/environ` of a live process is read again, for up to about a second.
