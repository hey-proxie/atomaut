/** One line of a document that is not a heading, with the name of the section it is in, lowercased. */
export type SectionLine = Readonly<{ section: string; line: string }>;

/** A section a document's headings open, by its lowercased name and its heading level. */
export type OpenSection = Readonly<{ name: string; level: number }>;

/** Whether a section's name is one the lines are read for. */
export type SectionTest = (name: string) => boolean;

/** What a line read is taken with: the section open before it, the lines read so far, and which sections are read. */
export type SectionTaking = { open: OpenSection | null; lines: SectionLine[]; isTracked: SectionTest };

/** What a line read leaves: the section open after it, and the line it reads, or null when it reads none. */
export type LineReading = { open: OpenSection | null; line: SectionLine | null };
