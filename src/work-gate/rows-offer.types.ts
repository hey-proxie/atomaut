/** A `priority:chairman` label that the chairman's login did not add, with who added it. */
export interface ChairmanIgnored {
  number: number;
  actor: string | null;
}

/** What `readChairmanPriority` reads: the verified chairman rows, the labels ignored, and the rows whose history could not be read. */
export interface ChairmanReading {
  chairmanRows: Set<number>;
  ignored: ChairmanIgnored[];
  unread: number[];
}

/** Who added a chairman label, from the row's history; `null` when no event shows it. */
export interface ChairmanLabeller {
  actor: string | null;
}
