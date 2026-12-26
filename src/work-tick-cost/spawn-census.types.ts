/** The types of spawn-census.test.ts. */

/** A spawn record of the census, read by the command it ran. */
export type CensusCommand = { cmd: string };

/** A spawn record of the census, read by the phase it ran in. */
export type CensusPhase = { phase?: string };
