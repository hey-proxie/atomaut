/** One closed row of a fixture: its number, whether it carries the Haiku label, when it closed, the effort each turn names (`undefined`: a turn whose record names none), and its rejections. */
export type Fixture = { number: number; haiku: boolean; closedAt: number; efforts?: (string | undefined)[]; rejections?: number };

/** Which kind of rows a fixture builds: the Haiku-labelled ones, or the others. */
export type FixtureGroup = { haiku: boolean };

/** Changes the fixture row at `index` from its default. */
export type FixtureTweak = (index: number) => Partial<Fixture>;

/** Whether a fixture's turns keep the effort they name (`recorded`) or have it taken off (`removed`). */
export type EffortRecording = "recorded" | "removed";
