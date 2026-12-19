---
"agent-org": patch
---

A lockfile change that adds an entry published inside pnpm's release-age window (1440 minutes, the hosts' rule) is now held in CI (HEY-203). A new `release-age` job, which `gate` needs, asks the registry when each new entry was published and fails naming the entry and the time a rerun passes. The board also keeps each clone's `node_modules` at its origin's lockfile: a sweep every 10 minutes installs `--frozen-lockfile` when `origin/<default branch>`'s lockfile moved, after the same check, and never over a dirty tree or a checkout a `beforeTick` moves. `AGENT_ORG_CLONE_INSTALL_MS` sets its interval.
