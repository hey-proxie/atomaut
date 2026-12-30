---
"atomaut": patch
---

On a host that declares a `stateDir`, the messaging ledger, the chairman queue, the messaging plugin's files and the voiceprint are now kept in it, and doctor's messaging rows read it. They were kept in `~/.local/state/atomaut`; the update moves what is there in `messaging/` and `voice/` and leaves links. A host that declares none sees no change.
