# Small throwaway folders are sent to memory as they are made

A run's `TMPDIR` holds both tiny folders that force many saves (browser profiles, git fixtures) and gigabytes of scratch files, caches and recordings. We keep `TMPDIR` on the drive, and load a small preload into every Node process of a session through `NODE_OPTIONS`. It makes named kinds of folder in the session's memory folder under `/dev/shm`, and falls back to the drive when there is no room. The kinds are browser profiles and the folders a test runner's processes make (HEY-487).

## Considered options

- **Point `TMPDIR` at memory and send the known large folders back to the drive.** Simpler, and it covers every program. But any large folder nobody listed lands in memory, and runs have no memory limit to stop it.
- **A size-limited tmpfs for each run.** It needs root, or a mount namespace that hides the folder from the board's sweeps.
- **A setting in each repository.** The ticket rules out anything a repository has to remember.

## Consequences

- Folders made by programs other than Node, or by a command that replaces `NODE_OPTIONS`, stay on the drive.
- atomaut's own suite gives each test file a folder of its own, so the preload does not reach what tests make. Its whole run root is made in the memory folder instead, when there is room then: everything under it, caches and traces too, is in memory, and the run's limits see it as one entry. A full run measured 360 MB at its peak.
- The preload is TypeScript in the tool, and is installed as CommonJS with its types stripped, so whatever Node a repository runs can load it.
- The preload file must outlive every run that names it, because a missing `--require` file stops every `node` command. It is stored under its content hash and never removed by an update.
- Programs find these folders by listing `TMPDIR`, so each folder made in memory has a symbolic link of its name there (HEY-494). A link that cannot be made means the drive. The plain forms' callers remove folders with calls the preload does not wrap, so a link may dangle until the run's `TMPDIR` is removed.
