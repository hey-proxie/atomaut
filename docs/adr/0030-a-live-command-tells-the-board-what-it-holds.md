# A live command tells the board what it holds

The jobserver keeps its leases in memory, and the instance restarts for each update, several times an hour on a busy day. A restart forgot every fixed lease, and a command that started while the board was away was never counted, so the same cores were leased twice. The process that holds a share now connects again whenever it has no connection and tells the board its real jobs and memory. The board takes that on without an admission check, and gives out nothing new for its first 5 seconds, so that the live commands are back first.

## Considered options

- **Write the leases to disk.** The board would know them at once after a restart, detached ones too. But it cannot cover a command that started on its own estimate, which would still need to tell the board, and a file can disagree with what really runs.
- **Find the commands by their scopes.** The scopes show memory but not the jobs, and a command outside a run has none.
- **Refuse to start while the board is away.** Nothing would be miscounted, but a stopped board would then stop every worker, which HEY-143 rules out.

## Consequences

- The leases can add up to more than the cores when a command that ran on an estimate is taken on. Nothing more is leased until enough of them end.
- Each restart delays new asks by up to 5 seconds.
- A lease from `budget acquire` has no process that stays, so a restart still loses it.
- A command started by a version without this cannot tell the board, and is not counted after a restart.
