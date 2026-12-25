---
"atomaut": patch
---

The monitoring tunnel stays up when somebody logs in to the shipping host with its key: only the tunnel's own `release` ends it, any other command is refused with the reason, and `atomaut update` replaces the installed script.
