---
"agent-org": patch
---

`messaging:listen` starts on a ticket-only host with no GitHub account declared, where it refused with `no GitHub account is declared ... (#1967)`, so `agent-org start listener` there gave a service that never listened. A ticket-only host has no rows for the listener to answer requests on, so it writes nothing to GitHub, and its services declare no `GH_CONFIG_DIR`. Its GitHub writer refuses every call with the same #1967 reason, so nothing is ever written as whoever `gh` last logged in as. A host with a project is refused as before.
