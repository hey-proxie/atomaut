/** The caller's side of a label strip: the tracker's repository, the guarded `gh`, the line printer, and the prefix its log lines carry. */
export type StripLabelsDependencies = { repo: string; gh: (commandArguments: string[]) => unknown; say: (line: string) => void; logPrefix?: string; };
/** One row whose claim labels are being stripped: its number, repository, the labels to take off, and the caller's runner and printer. */
export type StripRow = {
  rowNumber: number;
  repo: string;
  toStrip: string[];
  gh: (commandArguments: string[]) => unknown;
  say: (line: string) => void;
  logPrefix: string;
};
