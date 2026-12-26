/** One step of a plan: its number, its title as the plan words it (empty when the plan gives none), the plan's text for it, and the paths its section lists (none for a row). */
export type StepSection = Readonly<{ step: number; title: string; text: string; paths: readonly string[] }>;

/** One step of a plan as the board's run detail lists it (A11-219): its number and its title. */
export type PlannedStep = Readonly<{ n: number; title: string }>;

/** A line of the plan that is outside every code fence, with its place in the text. */
export type PlanLine = Readonly<{ index: number; line: string }>;

/** The level and text of a heading line. */
export type HeadingParts = { level: number; text: string };

/** Where a step heading sits in the plan: the lines and the text, and the heading's entry, level and step. */
export type SectionAt = { all: string[]; lines: PlanLine[]; at: number; entry: PlanLine; heading: { level: number; step: number } };

/** A step heading: its level, and the step number it names. */
export type StepHeading = { level: number; step: number };

/** The state of a scan of a plan's table rows: whether the scan is under a steps heading, and the table's header lines so far. */
export type RowScan = { under: boolean; header: string[] };
