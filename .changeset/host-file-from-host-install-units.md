---
"atomaut": patch
---

On a host set up with `host:install`, `state:path` and the `ticket:*` commands run with no `ATOMAUT_HOST` now read the host file its services use, also through the `atomaut` command when `~/.atomaut/host.json` exists.
