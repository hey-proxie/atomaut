/** The body of a refused request: the sentence that says why. */
export type ErrorBody = { error: string };

/** What the interventions route answers for the day: how many were recorded today. */
export type InterventionsSummary = { today: number };
