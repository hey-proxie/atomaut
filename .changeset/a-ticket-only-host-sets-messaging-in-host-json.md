---
"agent-org": minor
---

A ticket-only host (a host file with a `tickets` block, no `primary` and no projects) sets its messaging in the `tickets.messaging` key of its host file, with the same keys and the same refusals as a project's `messaging` key. `agent-org plugin install voice` writes it there, `messaging:listen` reads it, and `agent-org doctor` runs the voice plugin's rows (Whisper, Kokoro, microphone, listener microphone) on such a host. `messaging:listen` on a ticket-only host with no `tickets.messaging` now refuses by name and says where messaging is set, where it used to answer OFF. A host with a project still reads its project's `messaging` key and refuses a `tickets.messaging` in its host file. The voice rows' fix lines now name `agent-org plugin config voice <setting>=<value>`, which writes whichever file the host uses, and no longer name `project.json`.
