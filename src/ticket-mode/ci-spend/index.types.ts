/** The budget in weighted minutes (0 for none), and whether a run that works only in public repositories is held too. */
export type CiSettings = Readonly<{ budget: number; holdPublic: boolean }>;
