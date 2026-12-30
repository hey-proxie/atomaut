/** One of the ten findings of the incident: the ticket it became, the run that found it, the repository it named and its words. */
export type TenFinding = Readonly<{ key: string; run: string; repository: string; title: string; description: string }>;
