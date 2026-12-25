/** A row of the project board as the milestone and org-health tests build it: any fields, always a number. */
export type BoardRow = Record<string, unknown> & { number: number };

/** One order the org-health tick reports, identified by its subject. */
export type OrderSubject = { subject: string };

/** One order the org-health tick reports, read through its prompt text. */
export type OrderPrompt = { prompt: string };
