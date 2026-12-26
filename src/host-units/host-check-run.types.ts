/** Whether systemd was there to be asked, which a run of the check carries with it. */
export type SystemdAsked = { asked: boolean };

/** What `--fix` runs with: whether systemd was there to be asked, and whether the repairs are only said (`--dry-run`). */
export type FixRun = { dryRun: boolean; asked: boolean };
