/** How the fake misbehaves. Each field is one control; the default is a launchd that works. */
export type Faults = Partial<{
  noGuiDomain: boolean;
  /** `start instance` call numbers (1-based) that exit with the status, loading and writing nothing. */
  startFails: Record<number, number>;
  /** `start instance` exits 0 on this call and writes and loads nothing. */
  startDoesNothing: number;
  /** `start instance` run from the copy writes the plist the checkout would. */
  ignoresToolRoot: boolean;
  /** The plist's text carries a counter, so a repeat with the same tool root still differs. */
  plistDriftsEveryRun: boolean;
  /** A label loaded before the check starts. */
  loadedAtStart: boolean;
  /** `bootout` leaves the label loaded. */
  bootoutIgnored: boolean;
  /** `stop instance` leaves the label loaded for this many `launchctl print` calls (Infinity: for good). */
  stopLeavesLoadedFor: number;
  stopExit: number;
}>;
