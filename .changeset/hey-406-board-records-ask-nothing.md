---
"atomaut": patch
---

Arming or disarming a pull request no longer starts a decisions round that takes it out of the merge queue (HEY-406). The board keeps a record of the Decisions entries it writes for the record alone (`arm`, `disarm`, `config` set, `start-anyway`), and they are no change of a ticket's text: they start no round, re-plan nothing and do not end a Grill.
