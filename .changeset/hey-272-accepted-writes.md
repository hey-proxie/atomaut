---
"atomaut": patch
---

A write made through the MCP server is answered within 12 s when the tracker is slow: the board keeps the write it answered "not yet" and finishes it, and a repeated call does not do it twice. "Is ticket:serve running?" is said only when the board does not answer at all (HEY-272).
