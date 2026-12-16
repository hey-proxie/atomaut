---
"agent-org": patch
---

HEY-123: a refused start of the `instance` or `ui` service is no longer restarted every 10 s. `ticket:serve` and `ticket:ui` now exit 2, not 1, when the settings refuse the host file (it does not parse, or a field is wrong) or their port cannot be listened on, so the systemd units stop on it, as their `RestartPreventExitStatus=2` meant to. The macOS plists of `instance` and `ui` now set `AGENT_ORG_REFUSED_EXIT=0`, as the `listener`'s does, and `agent-org` exits 0 on a refusal under it. `agent-org update` does not rewrite these plists: on a Mac, run `agent-org start instance` and `agent-org start ui` once. After fixing what was refused, run `agent-org start` for the service that stopped.
