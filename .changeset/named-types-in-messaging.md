---
"atomaut": patch
---

Messaging's ledger lines, GitHub's answers and Telegram's updates have named types, in place of `any`. A ledger line holding only `null` is now refused with "is not a ledger line", where it crashed. Nothing else behaves differently, and the ledger file is written as before.
