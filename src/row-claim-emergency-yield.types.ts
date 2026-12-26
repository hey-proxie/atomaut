/** The fake code host's world for the emergency yield: the emergency rows, the incidents, the chairman's rows, the claimed rows, the pull requests, and the blocking edge. */
export type EmergencyWorld = {
  /** rows carrying `priority:emergency`: who added it last (`null`: unreadable), and the body */
  emergency?: Record<number, { actor: string | null; body: string; }>;
  /** the tracker's incident items, by number */
  incidents?: Record<number, { state: string; labels: string[]; body: string; }>;
  /** rows carrying `priority:chairman`, by number (the newest labeller is `CHAIRMAN`) */
  labelled?: Record<number, string>;
  claimed?: ClaimedRow[];
  prs?: { number: number; path: string; closes?: number; }[];
  blockedBy?: number[];
};

/** A row that holds files of its own, as the world's claimed rows do. */
export type ClaimedRow = { number: number; files: string[]; };
