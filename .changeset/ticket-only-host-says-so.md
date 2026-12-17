---
"agent-org": patch
---

On a ticket-only host (a host file with `tickets` and no `primary`), `host:check` in every mode (`--fix`, `--install`, `--json`) says `this is a ticket-only host` and stops with exit 0 before it reads the host declaration or writes a unit, and `pr:open` outside a ticket run refuses by name with exit 2 instead of running its row checks against a blank project. `update`'s host-check history keeps the true reason (HEY-150).
