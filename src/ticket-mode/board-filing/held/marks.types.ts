/** What a person decided of held filings: which are released for filing, which are dismissed and why, and which are merged into another filing or ticket. */
export type FilingMarks = Readonly<{
  released: Readonly<Record<string, number>>;
  dismissed: Readonly<Record<string, Dismissal>>;
  merged: Readonly<Record<string, string>>;
}>;

/** Says whether one value of a mark list is as it should be. */
export type ValueCheck = (each: unknown) => boolean;

/** A dismissal: when it was made, and why. That of a shared reason also keeps the places it was shown (HEY-720). */
export type Dismissal = Readonly<{ at: number; reason: string; places?: readonly string[] }>;
