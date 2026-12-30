---
"atomaut": patch
---

One long log line cannot stall the board while it is checked for secrets: every secret pattern takes linear time, a stored row of more than 65,536 characters is hidden unread, and stored rows are judged in short turns (HEY-598).
