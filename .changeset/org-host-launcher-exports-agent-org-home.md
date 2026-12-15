---
"agent-org": patch
---

The `agent-org` command that `host:install` writes on an org host now sets `AGENT_ORG_HOME` and `AGENT_ORG_HOST` the way the shim from `install.sh` does. Before, on a host whose agent-org home is not `~/.agent-org`, a shell that set neither started the tool in `~/.agent-org`, not in the home whose `current` the command ran, and every `update` replaced the shim with this command. A value the shell already sets is kept, and `AGENT_ORG_HOST` is set only when the home has a `host.json`. **The next `host:install` or `update` rewrites the command.**
