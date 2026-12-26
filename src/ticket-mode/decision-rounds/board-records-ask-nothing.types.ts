/** The file a started decision round writes: the Decisions lines it added. */
export type DecisionsRoundFile = { added: string[] };

/** What a started decision round leaves for the test to read: the brief its worker is given, and the Decisions lines the round added. */
export type RoundReadout = Readonly<{ brief: string; added: string[] }>;
