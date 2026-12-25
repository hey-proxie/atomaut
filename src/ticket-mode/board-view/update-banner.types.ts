/**
 * What the drain record and the queue say, as the board is sent it: the release waited for, when the wait ends (ms), the runs still live, whether the wait has ended, and how many runs it stopped.
 * The instance reads `update-drain.json` and sends the board this note; a non-breaking update never has one, so it shows nothing here.
 */
export type UpdateNote = Readonly<{ target: string; deadline: number; finishing: number; forced: boolean; stopped: number }>;

/**
 * What the board knows of the update when it words a run's lines: the drain, and the version the instance runs.
 * A run's own version is shown only when it is not the instance's.
 */
export type UpdateView = Readonly<{ note: UpdateNote | null; instanceVersion: string | null }>;
