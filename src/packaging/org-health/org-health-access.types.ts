/** The team-access fact as the tick is handed it: the teams read, each with the repositories it reaches. */
export type TeamAccessTeams = { teams: unknown[] };

/** The team-access fact after the reader ran: each team with the repositories it reached, in listing order. */
export type ReadTeamAccessFact = { teams: { reached: unknown }[] };
