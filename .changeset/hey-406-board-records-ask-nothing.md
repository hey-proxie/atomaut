---
"atomaut": patch
---

Arming or disarming a pull request no longer starts a decisions round that takes it out of the merge queue (HEY-406). The board keeps a record of the Decisions entries it writes for the record alone (`arm`, `disarm`, `config` set, `start-anyway`), and no comparison of a ticket's text counts them.
