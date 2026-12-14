---
"agent-org": patch
---

On a host whose `node` is not at `~/.local/bin/node` (one from nvm, say) every shipped unit that starts it failed `203/EXEC` and no check said so, so the `/tmp` janitor never ran (HEY-35). The host install, the one a person runs and the one an update runs, now links the node it runs under at `~/.local/bin/node` and in `binDir` when neither holds one. **After this update the units that were failing start running**, the dispatching, posting and kernel-reboot timers among them; a timer you do not want stays off once you disable it, since an update leaves a disabled timer as it is. `host:check` reports `NODE MISSING`, and `UNIT FAILED` for a shipped service whose last run failed, and the board's `/tmp` note names the janitor under the project's own unit prefix.
