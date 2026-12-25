/** One order the org-health tick raises: the signal it is about, the session it goes to, and its prompt. */
export interface TickOrder {
  subject: string;
  session: string;
  prompt: string;
}
