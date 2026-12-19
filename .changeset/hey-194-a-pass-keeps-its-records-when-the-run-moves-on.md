---
"agent-org": patch
---

A watch pass that asked the arm bot or reran a red check, and then finds its run was handed a round while it read, now keeps the record of what it did. The next watch after the round no longer asks the arm bot again or reruns the same check again at the same head, and the wait for an approved pull request to queue counts from the first ask (HEY-194).
