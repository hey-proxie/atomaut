/**
 * Types of `update-safety.ts`: what an update last saw, as the status file holds it, and how that file is read.
 */

/** What `update` last saw, for `doctor` to say how far behind the install is, and since when, without the network. */
export type UpdateStatus = Readonly<{
  checkedAt: string;
  channel: "release" | "main";
  /** The version `current` names (`v0.273.0`, or `main-<sha>`), or the checkout's release tag or short commit before the install has migrated. */
  installed: string;
  /** The newest release tag, or `main` on the main channel. */
  latest: string;
  /** When `latest` was cut: its commit's date. */
  latestSince: string;
}>;

/**
 * What the status file holds: nothing yet (`absent`), a status, or a file that cannot be read or is not a status (`unreadable`). The last is never
 * read as clean: `doctor` fails on it, and the run that reads it writes the file again.
 */
export type StatusFile = { kind: "absent" } | { kind: "unreadable"; why: string } | { kind: "status"; status: UpdateStatus };

/** Reads the text of the status file at `path`, or null when there is no file. */
export type StatusReader = (path: string) => string | null;
