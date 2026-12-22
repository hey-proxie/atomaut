# A moved folder leaves a link at its old path

When an update moves the tool home or a state folder to a new name, it moves it at once, even with runs live, and leaves a symbolic link at the old path. Live runs, git worktrees, queue entries and the update process itself all hold absolute old paths that no rewrite can reach. On 2026-12-22 a move without a link had the running update recreate the old home, and live runs recreate files under the old state path (HEY-280).

## Considered options

- **Wait until no run is live.** A busy host may never be quiet. The new release already looks in the new place, so until the move it would start on an empty state folder.
- **Rewrite every stored path.** The host file, units and launcher are rewritten. The environment and working files of a running process cannot be.

## Consequences

- The old path stays as a link until a later release removes it.
- Code that asks whether a folder has moved must treat a link to the new folder as moved, not as a second folder.
- Paths that may be spelled either way are compared by their real path. The pruning of version folders is one such place.
