---
"atomaut": patch
---

The secret patterns now hide password, token and key variables (`MY_PASS=`, `DB_PWD=`, a key after a space) and PGP key blocks, and the board uses the one list everywhere. After the update, `atomaut update` gives the collector the new list.
