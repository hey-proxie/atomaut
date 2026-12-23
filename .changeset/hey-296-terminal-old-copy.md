---
"atomaut": patch
---

An update now ends an older copy of the web terminal that atomaut installed and that still holds the terminal's port, and starts the terminal service again; `atomaut start terminal` and a restart of it end such a copy too. A program on that port that is not such a copy is left alone and named in the log, with the condition it did not meet (HEY-296).
