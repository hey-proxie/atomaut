/**
 * Why the board could not queue what an earlier run of this request made, in one line (`refusal`), and whether the writer has been asked again with it (`reasked`). Both are absent on an entry no refusal touched, and on
 * an entry an older release wrote.
 */
export type Refused = Readonly<{ refusal?: string; reasked?: boolean }>;
/**
 * The state on disk. A key in `tickets` (`majorKey`, `redGroupKey`) is never requested again, except a `failed` one, which is asked again after a wait (`due`), and a `filed` one the board could not queue, which is asked again once, at once, with the refusal's words. `reruns` maps a pull request to the head whose failed checks were rerun once, so a red head is rerun once and the second red files.
 */
export type DependencyState = { tickets: Record<string, Entry>; reruns: Record<string, string> };

/** A request the writer has not finished. `attempts` counts the runs that ended making no ticket before this one. A re-ask carries the refusal it was asked with. */
export type Requested = Readonly<{ state: "requested"; writerRun: string; at: number; attempts: number }> & Refused;
/** A request that made a ticket: its key, whether the board is to queue it (a run that made exactly one, ending well), and whether it has; a ticket it could not queue carries the refusal. */
export type Filed = Readonly<{ state: "filed"; ticket: string; queue: boolean; queued: boolean }> & Refused;
/**
 * A request whose run ended making no ticket, why, when, how many runs have, and the tool's release that recorded it (absent on an entry an older release wrote, and when the release could not be read). A re-ask that made none
 * keeps the refusal it was asked with. The sweep removes it once its pull request is no longer open, so no one edits the file by hand.
 */
export type Failed = Readonly<{ state: "failed"; attempts: number; at: number; reason: string; release?: string;
  /** The writer found nothing to file (HEY-555): it is not asked again for a day, whatever its attempts or the release. */
  declined?: boolean }> & Refused;
export type Entry = Requested | Filed | Failed;
