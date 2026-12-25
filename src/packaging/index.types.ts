/** A row of the project board as the milestone and org-health tests build it: any fields, always a number. */
export type BoardRow = Record<string, unknown> & { number: number };

/** One order the org-health tick reports, identified by its subject. */
export type OrderSubject = { subject: string };

/** One order the org-health tick reports, read through its prompt text. */
export type OrderPrompt = { prompt: string };

/** One order the gate prints on stdout as a JSON line, as the org-health process tests read it. */
export type GateStdoutOrder = { session: string; cause: string; subject: string; causeKey: string };

/** One order the org-health tick returns, read through its session, cause, subject, discriminator and prompt. */
export type OrgHealthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string };
