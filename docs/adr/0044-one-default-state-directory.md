# A host that declares no `stateDir` keeps all its state in `~/.local/state/atomaut`

Ticket mode defaulted to `~/.local/state/atomaut` and `stateEntryPath` to `~/.cache/atomaut`, so a host that declared nothing had its state in two places. The one default is `~/.local/state/atomaut`: the queue, the ticket worktrees and the jobserver's socket are already there, and a cache folder may be emptied by anyone at any time. An update moves the entries of `~/.cache/atomaut` one at a time, each leaving a link at its old path (ADR 0025). `~/.cache/atomaut/tmp` holds temporary files, not state, and stays.

## Considered options

- **`~/.cache/atomaut` for both.** The queue and live git worktrees would move, and would then sit where a cache cleaner may delete them.
- **Move `~/.cache/atomaut` whole.** The target already exists on every ticket-mode host, and the `tmp` of every live run is inside the folder.
- **Read the old place when the new one has no entry.** Every reader and every outside caller of `state:path` would carry two places for good.

## Consequences

- `~/.cache/atomaut` stays a real folder, holding `tmp` and the links, until a later release removes the links.
- A run on an older release can still write a new file, or replace a link with a file, in the old folder. The next update moves the first and sets the second aside. Nothing is deleted.
