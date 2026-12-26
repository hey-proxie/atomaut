/** One stash as `git stash list` prints it: its ref, such as `stash@{0}`, and its subject line. */
export type StashEntry = { ref: string; subject: string; };

/** The branch a stash was made on and the label its author gave it; each is null when it cannot be told. */
export type StashOwner = { branch: string | null; label: string | null; };
