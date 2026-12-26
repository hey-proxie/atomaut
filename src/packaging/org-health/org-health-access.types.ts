/** The team-access fact as the tick is handed it: the teams read, each with the repositories it reaches. */
export type TeamAccessTeams = { teams: unknown[] };

/** The team-access fact after the reader ran: each team with the repositories it reached, in listing order. */
export type ReadTeamAccessFact = { teams: { reached: unknown }[] };

/** A stand-in for the team-access read that the tick is handed. */
export type TeamAccessSeam = () => unknown;

/** An order the tick offers: what it is about, the session it goes to, and the prompt it carries. */
export type TickOrder = { subject: string; session: string; prompt: string };
