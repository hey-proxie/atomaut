# A Claude reviewer's shell commands are sandboxed, not the program

When Codex's limit is spent, a review runs on Claude Code and must have the rights a Codex reviewer has: it writes in its checkout and temporary folders and nowhere else. We run each of its shell commands in `bwrap`, through `CLAUDE_CODE_SHELL_PREFIX`, and give it no edit tool. The program itself runs outside, as Codex's does, so it can keep its login fresh while the code under review can neither read that login nor write Claude's settings.

## Considered options

- **Claude Code's own sandbox.** It also needs `socat`, which the host does not have, and by default it runs commands unsandboxed when it cannot start.
- **The whole program inside `bwrap`.** Its config folder would have to be writable, so reviewed code could add a hook that later runs outside the sandbox, and a login refreshed inside could be lost to every other session on the host.

## Consequences

- A host without a working `bwrap` starts no Claude reviewer, and says so.
- The sockets that would run a command outside the sandbox (the user's systemd bus, docker, lxd, herdr) are hidden too: `--ro-bind / /` leaves them connectable.
- The protection rests on Claude Code passing every shell command through the prefix. An end-to-end test proves the script, and a Claude Code update that changes the prefix has to be checked by a real start.
