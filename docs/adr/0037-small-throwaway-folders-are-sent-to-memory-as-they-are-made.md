# Small throwaway folders are sent to memory as they are made

A run's `TMPDIR` holds both tiny folders that force many saves (browser profiles, git fixtures) and gigabytes of scratch files, caches and recordings. We keep `TMPDIR` on the drive, and load a small preload into every Node process of a session through `NODE_OPTIONS`. It makes named kinds of folder in the session's memory folder under `/dev/shm`, and falls back to the drive when there is no room. Browser profiles are the first kind (HEY-487); test folders are to follow.

## Considered options

- **Point `TMPDIR` at memory and send the known large folders back to the drive.** Simpler, and it covers every program. But any large folder nobody listed lands in memory, and runs have no memory limit to stop it.
- **A size-limited tmpfs for each run.** It needs root, or a mount namespace that hides the folder from the board's sweeps.
- **A setting in each repository.** The ticket rules out anything a repository has to remember.

## Consequences

- Folders made by programs other than Node, or by a command that replaces `NODE_OPTIONS`, stay on the drive.
- The preload is TypeScript in the tool, and is installed as CommonJS with its types stripped, so whatever Node a repository runs can load it.
- The preload file must outlive every run that names it, because a missing `--require` file stops every `node` command. It is stored under its content hash and never removed by an update.
